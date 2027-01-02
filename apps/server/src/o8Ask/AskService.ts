/**
 * oper8's Ask. Each action gets a question of its own, so one yes covers one thing, and the
 * question waits for a message, so the agent works on and a restart loses nothing. The record
 * beside it follows the answer and then what the agent says came of it.
 */
import {
  CommandId,
  MessageId,
  NodeId,
  RuntimeRequestId,
  type ThreadId,
  TurnItemId,
} from "@oper8/contracts/baseSchemas";
import {
  type O8Ask,
  type O8AskAction,
  O8AskError,
  type O8AskSetOnlyFinalInput,
  O8AskState,
  type O8AskSubscribeInput,
  type O8AskUndoInput,
} from "@oper8/contracts/o8Ask";
import {
  isDelegatedAppThread,
  type OrchestrationV2DomainEvent,
} from "@oper8/contracts/orchestrationV2";
import * as IdAllocator from "@oper8/provider-core/server/IdAllocator";
import { randomUuidV4 } from "@oper8/provider-core/server/randomUuid";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import { o8ThreadInCharge, registerO8TurnContextResolver } from "../o8/extensionApi.ts";
import { makeJsonStore } from "../o8/jsonStore.ts";
import * as MergeLock from "../o8MergeLock/MergeLock.ts";
import { describe } from "../o8ReviewLoop/reviewLoopRules.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import { forkParked } from "../serverActivation.ts";
import {
  ALLOW,
  answerOf,
  ASK_REQUEST_PREFIX,
  ASKS_FILE,
  askText,
  isAskRequest,
  KEEP_GOING_TEXT,
  needsNoCard,
  NOT_NOW,
  REACH_LABEL,
  shownAsks,
  trimAsks,
  updateAsk,
} from "./askRules.ts";

/** Past this many open cards in one chat, a person stops reading them. */
const MAX_WAITING_IN_CHAT = 10;

export type AskOutcome = "done" | "failed" | "undone" | "withdrawn";

export class AskService extends Context.Service<
  AskService,
  {
    readonly subscribe: (input: O8AskSubscribeInput) => Stream.Stream<O8AskState>;
    /** Puts up one card per action that needs one, and returns at once. */
    readonly ask: (input: {
      readonly threadId: ThreadId;
      readonly actions: ReadonlyArray<O8AskAction>;
    }) => Effect.Effect<ReadonlyArray<O8Ask>, O8AskError>;
    /** The asking agent's word on what came of an action. */
    readonly report: (input: {
      readonly threadId: ThreadId;
      readonly askId: string;
      readonly outcome: AskOutcome;
      readonly result: string;
    }) => Effect.Effect<O8Ask, O8AskError>;
    /** The person wants an action taken back: its agent is told to. */
    readonly undo: (input: O8AskUndoInput) => Effect.Effect<O8Ask, O8AskError>;
    /** Whether only what can't be undone gets a card. The person's to set, so no tool reaches it. */
    readonly setOnlyFinal: (
      input: O8AskSetOnlyFinalInput,
    ) => Effect.Effect<O8AskSetOnlyFinalInput, O8AskError>;
  }
>()("oper8/o8Ask/AskService") {}

const waits = (ask: O8Ask) => ask.status === "waiting";
const refuse = (message: string) => new O8AskError({ message });
const isRefusal = Schema.is(O8AskError);
const asRefusal = (cause: unknown) => (isRefusal(cause) ? cause : refuse(describe(cause)));

const make = Effect.gen(function* () {
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const store = yield* makeJsonStore<O8AskState, unknown>({
    stateDir,
    fileName: ASKS_FILE,
    schema: O8AskState,
    empty: { asks: [] },
  });
  const engine = yield* Orchestrator.OrchestratorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const eventSink = yield* EventSink.EventSinkV2;
  const ids = yield* IdAllocator.IdAllocatorV2;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const mergeLock = yield* MergeLock.make;

  const nowIso = Effect.map(DateTime.now, DateTime.formatIso);

  /** Changes one ask from what it is at that moment, and returns it as saved. */
  const change = Effect.fn("O8Ask.change")(function* (
    id: string,
    to: (ask: O8Ask) => Effect.Effect<Partial<O8Ask>, O8AskError>,
  ) {
    let saved: O8Ask | undefined;
    yield* store
      .modify((state) => {
        const ask = state.asks.find((candidate) => candidate.id === id);
        if (ask === undefined) return Effect.fail(refuse("There is no such ask."));
        return Effect.map(to(ask), (next) => {
          saved = { ...ask, ...next };
          return updateAsk(state, id, next);
        });
      })
      .pipe(Effect.mapError(asRefusal));
    return saved!;
  });

  const cardEvents = Effect.fn("O8Ask.cardEvents")(function* (
    ask: O8Ask,
    commandId: CommandId,
    place: number,
  ) {
    const { threadId } = ask;
    const { runs } = yield* projections.getThreadRecords(threadId, ["runs"], {
      runStatuses: ["running", "waiting"],
    });
    const run = runs.findLast((candidate) => candidate.rootNodeId !== null);
    if (run === undefined || run.rootNodeId === null) {
      return yield* refuse("Ask while your turn is running.");
    }
    // Clients show the oldest card first, so cards put up together keep the agent's order.
    const now = DateTime.add(yield* DateTime.now, { milliseconds: place });
    const nodeId = NodeId.make(`node:o8-ask:${ask.id}`);
    const base = {
      threadId,
      runId: run.id,
      nodeId,
      providerInstanceId: run.providerInstanceId,
      occurredAt: now,
    };
    const eventId = ids.allocate.event({ threadId, commandId });
    return [
      {
        ...base,
        id: yield* eventId,
        type: "node.updated",
        payload: {
          id: nodeId,
          threadId,
          runId: run.id,
          parentNodeId: run.rootNodeId,
          rootNodeId: run.rootNodeId,
          kind: "user_input_request",
          status: "waiting",
          countsForRun: false,
          providerThreadId: run.providerThreadId,
          providerTurnId: null,
          nativeItemRef: null,
          runtimeRequestId: ask.requestId,
          checkpointScopeId: null,
          startedAt: now,
          completedAt: null,
        },
      },
      {
        ...base,
        id: yield* eventId,
        type: "runtime-request.updated",
        payload: {
          id: ask.requestId,
          nodeId,
          providerTurnId: null,
          nativeRequestRef: null,
          kind: "user_input",
          status: "pending",
          responseCapability: { type: "message" },
          createdAt: now,
          resolvedAt: null,
        },
      },
      {
        ...base,
        id: yield* eventId,
        type: "turn-item.updated",
        payload: {
          id: TurnItemId.make(`turn-item:o8-ask:${ask.id}`),
          threadId,
          runId: run.id,
          nodeId,
          providerThreadId: run.providerThreadId,
          providerTurnId: null,
          nativeItemRef: null,
          parentItemId: null,
          // EventSink allocates the real position.
          ordinal: 0,
          status: "waiting",
          title: null,
          startedAt: now,
          completedAt: null,
          updatedAt: now,
          type: "user_input_request",
          requestId: ask.requestId,
          responseMode: "message",
          questions: [
            {
              id: "ask",
              header: REACH_LABEL[ask.action.reach],
              question: askText(ask.action),
              options: [
                { label: ALLOW, description: "This one action, one time." },
                { label: NOT_NOW, description: "The agent leaves it." },
              ],
            },
          ],
        },
      },
    ] satisfies ReadonlyArray<OrchestrationV2DomainEvent>;
  });

  const ask: AskService["Service"]["ask"] = Effect.fn("O8Ask.ask")(function* ({
    threadId,
    actions,
  }) {
    const thread = yield* threads.getThreadShell(threadId);
    if (thread === null) return yield* refuse("The asking chat is no longer here.");
    const askedAt = yield* nowIso;
    const locked = yield* mergeLock.holds(thread.projectId);
    const asked: O8Ask[] = [];
    const fresh: O8Ask[] = [];
    yield* store.modify((state) =>
      Effect.gen(function* () {
        const own = state.asks.filter((candidate) => candidate.threadId === threadId);
        const waiting = own.filter((candidate) => candidate.status === "waiting");
        for (const action of actions) {
          // An agent that lost its context asks again; the card is already up.
          const same = [...waiting, ...fresh].find(
            (candidate) => candidate.action.title === action.title,
          );
          if (same !== undefined) {
            asked.push(same);
            continue;
          }
          const id = `ask-${(yield* randomUuidV4).replaceAll("-", "").slice(0, 12)}`;
          const goesAhead = state.onlyFinal === true && needsNoCard(action, { locked, own });
          const next: O8Ask = {
            id,
            projectId: thread.projectId,
            threadId,
            requestId: RuntimeRequestId.make(`${ASK_REQUEST_PREFIX}${id}`),
            action,
            status: goesAhead ? "allowed" : "waiting",
            askedAt,
            answeredAt: goesAhead ? askedAt : null,
            answeredIn: null,
            ...(goesAhead ? { withoutCard: true } : {}),
            reply: null,
            result: null,
            endedAt: null,
          };
          asked.push(next);
          fresh.push(next);
        }
        if (waiting.length + fresh.filter(waits).length > MAX_WAITING_IN_CHAT) {
          return yield* refuse(
            `This chat already has ${waiting.length} asks waiting. Wait for answers first.`,
          );
        }
        return fresh.length === 0 ? state : { ...state, asks: trimAsks([...state.asks, ...fresh]) };
      }),
    );
    const commandId = CommandId.make(`command:o8-ask:${yield* randomUuidV4}`);
    const cards = fresh.filter(waits);
    if (cards.length === 0) return asked;
    yield* Effect.forEach(cards, (one, place) => cardEvents(one, commandId, place)).pipe(
      Effect.flatMap((events) => eventSink.write({ events: events.flat() })),
      // Without its card an ask can't be answered, and the agent hears of none of them.
      Effect.tapError(() =>
        store
          .modify((state) =>
            Effect.succeed({
              ...state,
              asks: state.asks.filter((kept) => !fresh.some((one) => one.id === kept.id)),
            }),
          )
          .pipe(Effect.ignore),
      ),
    );
    return asked;
  }, Effect.mapError(asRefusal));

  const takeCardDown = Effect.fn("O8Ask.takeCardDown")(function* (one: O8Ask) {
    yield* engine
      .dispatch({
        type: "thread.user-input.dismiss",
        commandId: CommandId.make(`command:o8-ask:dismiss:${one.id}`),
        threadId: one.threadId,
        requestId: one.requestId,
      })
      .pipe(Effect.ignore);
  });

  const report: AskService["Service"]["report"] = Effect.fn("O8Ask.report")(function* ({
    threadId,
    askId,
    outcome,
    result,
  }) {
    const at = yield* nowIso;
    const { asks } = yield* store.get;
    if (!asks.some((one) => one.id === askId)) {
      const own = asks.filter((one) => one.threadId === threadId && one.endedAt === null);
      return yield* refuse(
        `There is no ask ${askId}. Open in this chat: ${own.map((one) => `${one.id} (${one.action.title})`).join(", ") || "none"}.`,
      );
    }
    let waited = false;
    const saved = yield* change(askId, (one) => {
      if (one.threadId !== threadId) {
        return Effect.fail(refuse("Only the chat that asked can report on an ask."));
      }
      waited = one.status === "waiting";
      if (outcome === "withdrawn") {
        return waited ||
          one.status === "closed" ||
          (one.withoutCard === true && one.status === "allowed")
          ? Effect.succeed({ status: "closed", result, endedAt: at })
          : Effect.fail(refuse("This ask was already answered. Report done or failed."));
      }
      if (outcome === "undone") {
        return one.status === "done" || one.status === "failed" || one.status === "undoing"
          ? Effect.succeed({ status: "undone", result, endedAt: at })
          : Effect.fail(refuse("This action was never reported as done."));
      }
      if (one.status === "refused") {
        return Effect.fail(
          refuse(
            "The person said not now, and that stays on record. If they told you to go ahead since, no report is needed.",
          ),
        );
      }
      return Effect.succeed({
        status: outcome,
        result,
        endedAt: at,
        ...(one.answeredAt === null ? { answeredAt: at, answeredIn: "chat" as const } : {}),
      });
    });
    if (waited) yield* takeCardDown(saved);
    return saved;
  });

  /** What the person did to an ask outside its card's answers, said to the agent as their message. */
  const tellAgent = Effect.fn("O8Ask.tellAgent")(function* (one: O8Ask, text: string) {
    const key = `o8-ask:${yield* randomUuidV4}`;
    yield* threads.sendToThread({
      projectId: one.projectId,
      threadId: yield* o8ThreadInCharge(one.threadId),
      commandId: CommandId.make(`command:${key}`),
      messageId: MessageId.make(`message:${key}`),
      text,
      attachments: [],
      mode: "auto",
      createdBy: "user",
      creationSource: "web",
    });
  });

  const undo: AskService["Service"]["undo"] = Effect.fn("O8Ask.undo")(function* ({ askId }) {
    const saved = yield* change(askId, (one) =>
      one.status === "done" && one.action.undo.possible
        ? Effect.succeed({ status: "undoing" })
        : Effect.fail(refuse("This can't be undone from here any more.")),
    );
    yield* tellAgent(
      saved,
      `Undo this: ${saved.action.title}\n\n${saved.action.undo.how}\n\nThis is my yes to the undo and nothing else (${saved.id}).`,
    ).pipe(
      Effect.tapError(() =>
        change(askId, () => Effect.succeed({ status: "done" })).pipe(Effect.ignore),
      ),
    );
    return saved;
  }, Effect.mapError(asRefusal));

  const setOnlyFinal: AskService["Service"]["setOnlyFinal"] = Effect.fn("O8Ask.setOnlyFinal")(
    function* ({ onlyFinal }) {
      yield* store.modify((state) => Effect.succeed({ ...state, onlyFinal }));
      return { onlyFinal };
    },
    Effect.mapError(asRefusal),
  );

  const settle = Effect.fn("O8Ask.settle")(function* (
    requestId: string,
    request: Parameters<typeof answerOf>[0] | undefined,
  ) {
    const answer =
      request === undefined ? { status: "closed" as const, reply: null } : answerOf(request);
    if (answer === null) return;
    const at = yield* nowIso;
    let dismissed: O8Ask | undefined;
    yield* store.modify((state) => {
      const one = state.asks.find((candidate) => candidate.requestId === requestId);
      dismissed =
        one?.status === "waiting" && request?.status === "resolved" && answer.status === "closed"
          ? one
          : undefined;
      // The agent's own report takes the card down, and has already said what came of it.
      return Effect.succeed(
        one?.status !== "waiting"
          ? state
          : updateAsk(
              state,
              one.id,
              answer.status === "closed"
                ? { ...answer, endedAt: at }
                : {
                    ...answer,
                    answeredAt: at,
                    answeredIn: "card",
                    ...(answer.status === "refused" ? { endedAt: at } : {}),
                  },
            ),
      );
    });
    // Closing a question tells its agent nothing, which would leave it waiting for this card.
    if (dismissed !== undefined) {
      yield* tellAgent(
        dismissed,
        `**${dismissed.action.title}**\n\nClosed without an answer. Leave it.`,
      );
    }
  });

  const closeAsksOf = Effect.fn("O8Ask.closeAsksOf")(function* (threadId: ThreadId) {
    const at = yield* nowIso;
    yield* store.modify((state) => {
      const open = (one: O8Ask) =>
        one.threadId === threadId &&
        (one.status === "waiting" ||
          one.status === "allowed" ||
          one.status === "replied" ||
          one.status === "undoing");
      return Effect.succeed(
        state.asks.some(open)
          ? {
              ...state,
              asks: state.asks.map((one) =>
                open(one) ? { ...one, status: "closed" as const, endedAt: at } : one,
              ),
            }
          : state,
      );
    });
  });

  /** An agent that stopped without saying it undid something: the person can ask again. */
  const endUndosOf = Effect.fn("O8Ask.endUndosOf")(function* (threadId: ThreadId) {
    const undoing = (one: O8Ask) => one.threadId === threadId && one.status === "undoing";
    if (!(yield* store.get).asks.some(undoing)) return;
    const { runs } = yield* projections.getThreadRecords(threadId, ["runs"], {
      runStatuses: ThreadManagement.ACTIVE_RUN_STATUSES,
    });
    if (runs.length > 0) return;
    yield* store.modify((state) =>
      Effect.succeed({
        ...state,
        asks: state.asks.map((one) => (undoing(one) ? { ...one, status: "done" as const } : one)),
      }),
    );
  });

  const unregister = registerO8TurnContextResolver("o8.ask", ({ threadId }) =>
    Effect.gen(function* () {
      if ((yield* store.get).onlyFinal !== true) return undefined;
      const shell = yield* threads.getThreadShell(threadId);
      // A helper answers to the agent that sent it, which also set its limits.
      return shell === null || isDelegatedAppThread(shell) ? undefined : KEEP_GOING_TEXT;
    }).pipe(Effect.orElseSucceed(() => undefined)),
  );
  yield* Effect.addFinalizer(() => Effect.sync(unregister));

  const logged = <E>(effect: Effect.Effect<void, E>) =>
    effect.pipe(
      Effect.catchCause((cause) => Effect.logWarning("oper8 ask could not be updated", { cause })),
    );

  const start = Effect.gen(function* () {
    yield* forkParked(
      Stream.runForEach(engine.streamDomainEvents, (event) => {
        if (event.type === "runtime-request.updated" && isAskRequest(event.payload.id)) {
          return logged(settle(event.payload.id, event.payload));
        }
        if (event.type === "run.updated" && event.payload.completedAt !== null) {
          return logged(endUndosOf(event.threadId));
        }
        return event.type === "thread.deleted" ? logged(closeAsksOf(event.threadId)) : Effect.void;
      }).pipe(
        Effect.catchCause((cause) => Effect.logWarning("oper8 ask event stream failed", { cause })),
      ),
    );
    yield* forkParked(
      Effect.flatMap(store.get, ({ asks }) =>
        Effect.forEach(
          new Set(asks.filter((one) => one.status === "undoing").map((one) => one.threadId)),
          (threadId) => logged(endUndosOf(threadId)),
          { discard: true },
        ),
      ),
    );
    // An answer given while this was not listening is on the question itself.
    yield* forkParked(
      Effect.flatMap(store.get, ({ asks }) =>
        Effect.forEach(
          asks.filter((one) => one.status === "waiting"),
          (one) =>
            logged(
              projections
                .getRuntimeRequest(one.threadId, one.requestId)
                .pipe(Effect.flatMap((request) => settle(one.requestId, request))),
            ),
          { discard: true },
        ),
      ),
    );
  });

  return {
    service: AskService.of({
      subscribe: ({ recent = false }) =>
        store.changes.pipe(
          Stream.mapEffect((state) =>
            Effect.map(Clock.currentTimeMillis, (nowMs) => shownAsks(state, recent, nowMs)),
          ),
        ),
      ask,
      report,
      undo,
      setOnlyFinal,
    }),
    start,
  };
});

export const layer = Layer.effect(
  AskService,
  make.pipe(
    Effect.tap(({ start }) => start),
    Effect.map(({ service }) => service),
  ),
);
