/**
 * Sets a question nobody answers aside, so the messages behind it get their turn. Idea: @eyexayuh's
 * list that skips what needs input, https://x.com/eyexayuh/status/2112042083536236933
 */
import {
  CommandId,
  type ProviderTurnId,
  type RuntimeRequestId,
  type ThreadId,
} from "@oper8/contracts/baseSchemas";
import {
  O8SetAsideError,
  O8SetAsideState,
  type O8SetAsideStillHereInput,
} from "@oper8/contracts/o8SetAside";
import type { OrchestrationV2DomainEvent } from "@oper8/contracts/orchestrationV2";
import { randomUuidV4 } from "@oper8/provider-core/server/randomUuid";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import { makeJsonStore } from "../o8/jsonStore.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import { messageWaitingInLine } from "../orchestration-v2/QueuedRunOrder.ts";
import { forkParked } from "../serverActivation.ts";
import {
  asksTheSame,
  MAX_SET_ASIDE_IN_RUN,
  permissionQuestion,
  setAsideDueAt,
} from "./setAsideRules.ts";

const SET_ASIDE_FILE = "o8-set-aside.json";

export class SetAsideService extends Context.Service<
  SetAsideService,
  {
    readonly subscribe: () => Stream.Stream<O8SetAsideState>;
    readonly setOn: (input: O8SetAsideState) => Effect.Effect<O8SetAsideState, O8SetAsideError>;
    /** The owner is at the card, so the time starts over. */
    readonly stillHere: (input: O8SetAsideStillHereInput) => Effect.Effect<{}>;
  }
>()("oper8/o8SetAside/SetAsideService") {}

const make = Effect.gen(function* () {
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const store = yield* makeJsonStore<O8SetAsideState, unknown>({
    stateDir,
    fileName: SET_ASIDE_FILE,
    schema: O8SetAsideState,
    empty: { on: true },
  });
  const engine = yield* Orchestrator.OrchestratorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const watches = yield* FiberMap.make<ThreadId>();

  /** Live requests seen since the server started; a restart turns every older one into a message. */
  const waiting = new Map<RuntimeRequestId, ThreadId>();
  const touched = new Map<ThreadId, number>();
  const setAsideIn = new Map<
    ThreadId,
    { readonly turnId: ProviderTurnId; readonly count: number }
  >();
  /** What the orchestrator will not set aside, such as a request of a provider that can't. */
  const refused = new Set<RuntimeRequestId>();

  const newCommandId = Effect.map(randomUuidV4, (id) =>
    CommandId.make(`command:o8-set-aside:${id}`),
  );

  /** The live requests of a chat that hold up its line, and when each has waited long enough. */
  const requestsInTheWay = Effect.fn("O8SetAside.requestsInTheWay")(function* (threadId: ThreadId) {
    const { runs, runtimeRequests, turnItems } = yield* projections.getThreadRecords(
      threadId,
      ["runs", "runtimeRequests", "turnItems"],
      {
        runStatuses: ["running", "waiting", "queued"],
        runtimeRequestStatuses: ["pending"],
        turnItemTypes: ["user_input_request", "approval_request"],
        turnItemStatuses: ["waiting"],
      },
    );
    const live = runtimeRequests.filter(
      (request) => request.responseCapability.type === "live" && !refused.has(request.id),
    );
    const queued = runs.filter((run) => run.status === "queued");
    if (live.length === 0 || queued.length === 0) return [];
    const { messages } = yield* projections.getThreadRecords(threadId, ["messages"], {
      messageIds: queued.map((run) => run.userMessageId),
    });
    const next = messageWaitingInLine({ runs: queued, messages });
    if (next === undefined) return [];
    const setAsideIds = new Set(
      runtimeRequests.flatMap((request) => (request.setAsideAt === undefined ? [] : [request.id])),
    );
    const questionsOf = (requestId: RuntimeRequestId) => {
      const item = turnItems.find((one) => "requestId" in one && one.requestId === requestId);
      return item?.type === "user_input_request"
        ? item.questions
        : item?.type === "approval_request"
          ? [permissionQuestion(item)]
          : [];
    };
    const earlier = [...setAsideIds].map(questionsOf);
    const run = runs.find((candidate) => candidate.status !== "queued");
    return live.map((request) => {
      const mine = questionsOf(request.id);
      const inTurn = setAsideIn.get(threadId);
      return {
        request,
        runId: run?.id,
        // Its card is still in the chat, so a second wait would only cost time.
        dueAt: earlier.some((questions) => mine.length > 0 && asksTheSame(questions, mine))
          ? 0
          : setAsideDueAt({
              request,
              lineSinceMs: DateTime.toEpochMillis(next.requestedAt),
              touchedMs: touched.get(threadId),
              setAsideInRun: inTurn?.turnId === request.providerTurnId ? inTurn.count : 0,
            }),
      };
    });
  });

  const setAside = Effect.fn("O8SetAside.setAside")(function* (
    threadId: ThreadId,
    { request, runId }: Effect.Success<ReturnType<typeof requestsInTheWay>>[number],
  ) {
    const done = yield* engine
      .dispatch({
        type: "runtime-request.set-aside",
        commandId: yield* newCommandId,
        threadId,
        requestId: request.id,
      })
      .pipe(
        Effect.as(true),
        // Also the ordinary end of a race: it was answered in the same instant.
        Effect.catch((cause) =>
          Effect.logDebug("oper8 left a question open", {
            threadId,
            requestId: request.id,
            cause,
          }).pipe(Effect.as(false)),
        ),
      );
    if (!done) {
      refused.add(request.id);
      return;
    }
    if (request.providerTurnId === null) return;
    const before = setAsideIn.get(threadId);
    const count = (before?.turnId === request.providerTurnId ? before.count : 0) + 1;
    setAsideIn.set(threadId, { turnId: request.providerTurnId, count });
    if (count < MAX_SET_ASIDE_IN_RUN || runId === undefined) return;
    yield* engine.dispatch({
      type: "run.interrupt",
      commandId: yield* newCommandId,
      threadId,
      runId,
      reason: "It kept asking while you were away",
      holdQueue: false,
    });
  }, Effect.uninterruptible);

  const watch = Effect.fn("O8SetAside.watch")(function* (threadId: ThreadId) {
    for (;;) {
      if (!(yield* store.get).on) return;
      const [soonest] = (yield* requestsInTheWay(threadId)).toSorted(
        (left, right) => left.dueAt - right.dueAt,
      );
      // The next question, or the next message in line, starts this again.
      if (soonest === undefined) return;
      const wait = soonest.dueAt - (yield* Clock.currentTimeMillis);
      if (wait > 0) yield* Effect.sleep(wait);
      else yield* setAside(threadId, soonest);
    }
  });

  const startWatch = (threadId: ThreadId) =>
    FiberMap.run(
      watches,
      threadId,
      watch(threadId).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("oper8 could not look after a question", { threadId, cause }),
        ),
      ),
    );

  const hasWaiting = (threadId: ThreadId) => [...waiting.values()].includes(threadId);

  const onEvent = (event: OrchestrationV2DomainEvent) => {
    if (event.type === "runtime-request.updated") {
      const { id, status, responseCapability } = event.payload;
      if (status === "pending" && responseCapability.type === "live") {
        waiting.set(id, event.threadId);
        return startWatch(event.threadId);
      }
      waiting.delete(id);
      refused.delete(id);
      if (!hasWaiting(event.threadId)) touched.delete(event.threadId);
      return Effect.void;
    }
    if (event.type !== "run.updated" && event.type !== "run.created") return Effect.void;
    if (event.payload.status !== "queued" || !hasWaiting(event.threadId)) return Effect.void;
    // With a message behind it now, the orchestrator may decide otherwise.
    for (const [id, threadId] of waiting) if (threadId === event.threadId) refused.delete(id);
    return startWatch(event.threadId);
  };

  const start = forkParked(
    Stream.runForEach(engine.streamReactorEvents("lifecycle"), onEvent).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("oper8 set aside event stream failed", { cause }),
      ),
    ),
  );

  return {
    service: SetAsideService.of({
      subscribe: () => store.changes,
      setOn: Effect.fn("O8SetAside.setOn")(
        function* ({ on }) {
          yield* store.modify(() => Effect.succeed({ on }));
          if (on) yield* Effect.forEach(new Set(waiting.values()), startWatch, { discard: true });
          return { on };
        },
        Effect.mapError((cause) => new O8SetAsideError({ message: String(cause) })),
      ),
      stillHere: Effect.fn("O8SetAside.stillHere")(function* ({ threadId }) {
        touched.set(threadId, yield* Clock.currentTimeMillis);
        return {};
      }),
    }),
    start,
  };
});

export const layer = Layer.effect(
  SetAsideService,
  make.pipe(
    Effect.tap(({ start }) => start),
    Effect.map(({ service }) => service),
  ),
);
