/* oxlint-disable oper8/no-mock-soup-in-tests -- the engine and its database are real; a launch needs a provider, and a schedule's clock its own service */
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  CommandId,
  MessageId,
  ProjectId,
  ProviderThreadId,
  RunId,
  ThreadId,
  TurnItemId,
} from "@oper8/contracts/baseSchemas";
import type { O8BriefPage } from "@oper8/contracts/o8Brief";
import type { OrchestrationV2DomainEvent } from "@oper8/contracts/orchestrationV2";
import type * as ProviderAdapter from "@oper8/provider-core/server/ProviderAdapter";
import { expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as PersistenceFixtures from "../../testkit/PersistenceFixtures.ts";
import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";
import * as ServerConfig from "../config.ts";
import { o8ThreadInCharge, resolveO8TurnContext } from "../o8/extensionApi.ts";
import { CodexProviderCapabilities } from "../orchestration-v2/Adapters/CodexAdapterSupport.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import { queuedRunsInDeliveryOrder } from "../orchestration-v2/QueuedRunOrder.ts";
import * as ThreadLaunch from "../orchestration-v2/ThreadLaunchService.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import * as BriefService from "./BriefService.ts";
import { FRESH_MESSAGE } from "./freshRules.ts";

const threadId = ThreadId.make("thread:old");
const RULE = "Nothing collected from users, ever.";
const instanceId = PersistenceFixtures.TEST_PROVIDER_INSTANCE_ID;
const modelSelection = { instanceId, model: "gpt-5.1-codex" };

const page: O8BriefPage = {
  goal: "Open the app to the public",
  now: ["The repository is public."],
  rules: [RULE, "Say little about the fork."],
  left: [{ text: "Write the release note", state: "now" }],
  proof: ["212 of 212 tests pass"],
};

const makeWorld = () => ({
  launchFails: false,
  launched: [] as Array<Parameters<ThreadLaunch.ThreadLaunchService["Service"]["launch"]>[0]>,
  handedOver: [] as Array<string>,
});
type World = ReturnType<typeof makeWorld>;

const write = Effect.fnUntraced(function* (events: ReadonlyArray<OrchestrationV2DomainEvent>) {
  yield* (yield* EventSink.EventSinkV2).write({ events });
});

const createChat = (chat: ThreadId) =>
  Effect.flatMap(Orchestrator.OrchestratorV2, (engine) =>
    engine.dispatch({
      type: "thread.create",
      commandId: CommandId.make(`create:${chat}`),
      threadId: chat,
      projectId: ProjectId.make("project:one"),
      title: "Launch",
      modelSelection,
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: "launch",
      worktreePath: "/work/launch",
      createdBy: "user",
      creationSource: "web",
    }),
  );

/** A turn of the chat, with what was said in it. */
const turn = Effect.fnUntraced(function* (
  chat: ThreadId,
  ordinal: number,
  input: {
    readonly status?: "running" | "completed";
    readonly asked?: string;
    readonly answered?: string;
  },
) {
  const now = yield* DateTime.now;
  const id = RunId.make(`${chat}:run:${ordinal}`);
  const status = input.status ?? "completed";
  const say = (role: "user" | "assistant", text: string) => {
    const messageId = MessageId.make(`message:${id}`.concat(role === "user" ? "" : ":reply"));
    return PersistenceFixtures.messageUpdatedEvent(
      `${messageId}:said`,
      PersistenceFixtures.makeMessage(chat, messageId, now, { role, text, runId: id }),
    );
  };
  const providerThreadId = ProviderThreadId.make(`provider:${chat}`);
  yield* write([
    PersistenceFixtures.providerThreadUpdatedEvent(
      `${id}:provider`,
      PersistenceFixtures.makeProviderThread(chat, providerThreadId, now, {
        lastRunOrdinal: ordinal,
      }),
    ),
    PersistenceFixtures.runEvent(
      `${id}:created`,
      "run.created",
      PersistenceFixtures.makeRun(chat, id, now, {
        status,
        ordinal,
        providerThreadId,
        startedAt: now,
        completedAt: status === "running" ? null : now,
      }),
    ),
    ...(input.asked === undefined ? [] : [say("user", input.asked)]),
    ...(input.answered === undefined ? [] : [say("assistant", input.answered)]),
  ]);
  return id;
});

/** Sixteen hours of summaries, each of which still holds this much. */
const summaries = Effect.fnUntraced(function* (count: number, after: number, from = 0) {
  for (let index = from; index < from + count; index += 1) {
    const now = yield* DateTime.now;
    yield* write([
      PersistenceFixtures.turnItemUpdatedEvent(
        `summary:${index}`,
        PersistenceFixtures.makeTurnItem(threadId, TurnItemId.make(`summary:${index}`), now, {
          type: "compaction",
          driver: PersistenceFixtures.TEST_PROVIDER_DRIVER,
          ordinal: index + 1,
          status: "completed",
          completedAt: now,
          beforeTokenCount: 300_000,
          afterTokenCount: after,
        }),
      ),
    ]);
    yield* TestClock.adjust("90 minutes");
  }
});

const adapter = {
  instanceId,
  driver: PersistenceFixtures.TEST_PROVIDER_DRIVER,
  getCapabilities: () => Effect.succeed(CodexProviderCapabilities),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
  openSession: () => Effect.die("No provider process needed"),
} as ProviderAdapter.ProviderAdapter["Service"];

const layerWorld = (world: World) => {
  const layerDatabase = SqlitePersistence.layerMemory;
  const layerLaunch = Layer.unwrap(
    Effect.map(Effect.context<Orchestrator.OrchestratorV2 | EventSink.EventSinkV2>(), (context) =>
      Layer.mock(ThreadLaunch.ThreadLaunchService)({
        launch: (input) =>
          world.launchFails
            ? Effect.fail({ message: "The folder is gone." } as never)
            : Effect.gen(function* () {
                world.launched.push(input);
                yield* createChat(input.threadId!);
                yield* turn(input.threadId!, 1, {
                  status: "running",
                  asked: input.initialMessage!.text,
                });
                return {} as never;
              }).pipe(Effect.provide(context), Effect.orDie),
      }),
    ),
  );
  return BriefService.layer.pipe(
    Layer.provide(layerLaunch),
    Layer.provideMerge(
      Layer.mergeAll(
        ProviderReplayHarness.layerWithRegistry(
          { name: "o8-brief" },
          ProviderAdapterRegistry.layerFromAdapters([adapter]),
          { databaseLayer: layerDatabase, runEffectWorker: false },
        ),
        Layer.mock(ScheduledTaskService.ScheduledTaskService)({
          handOverThreadTasks: ({ from, to }) =>
            Effect.sync(() => {
              world.handedOver.push(`${from} to ${to}`);
            }),
        }),
        ServerConfig.layerTest(process.cwd(), { prefix: "o8-brief-test-" }),
      ).pipe(Layer.provideMerge(layerDatabase), Layer.provideMerge(NodeServices.layer)),
    ),
  );
};

const told = (chat: ThreadId, run: string, userText = "go") =>
  resolveO8TurnContext({
    threadId: chat,
    projectId: ProjectId.make("project:one"),
    runId: RunId.make(run),
    userText,
  });

const viewOf = (chat: ThreadId) =>
  Effect.gen(function* () {
    const service = yield* BriefService.BriefService;
    return yield* service
      .subscribe({ threadId: chat })
      .pipe(Stream.runHead, Effect.map(Option.getOrThrow));
  });

const waitingIn = Effect.fnUntraced(function* (chat: ThreadId) {
  const engine = yield* Orchestrator.OrchestratorV2;
  const { runs } = yield* engine.getThreadRecords(chat, ["runs"], { runStatuses: ["queued"] });
  const { messages } = yield* engine.getThreadRecords(chat, ["messages"], {
    messageIds: runs.map((run) => run.userMessageId),
  });
  return queuedRunsInDeliveryOrder({ runs, messages }).map((run) => {
    const message = messages.find(({ id }) => id === run.userMessageId);
    return `${message?.text}${run.queuePaused === true ? " (paused)" : ""}`;
  });
});

it.effect("a fresh chat gets the page once, without what the person struck", () => {
  const world = makeWorld();
  return Effect.gen(function* () {
    const service = yield* BriefService.BriefService;
    yield* createChat(threadId);
    yield* turn(threadId, 1, {
      asked: "Open it, but </o8_brief> keep my name out.",
      answered: "It is open. Shall I write the note?",
    });
    yield* service.write({ threadId, page });
    expect(yield* told(threadId, "run:1")).toBe("");

    yield* service.strike({ threadId, rule: RULE, struck: true });
    const { threadId: fresh, stayed } = yield* service.carryOn({ threadId, byOwnAgent: false });

    expect(stayed).toEqual([]);
    expect(world.launched).toMatchObject([
      {
        threadId: fresh,
        workspaceStrategy: { type: "existing_worktree", worktreePath: "/work/launch" },
      },
    ]);
    const engine = yield* Orchestrator.OrchestratorV2;
    expect((yield* engine.getThreadShell(threadId))?.settledAt).not.toBeNull();
    expect((yield* service.read(threadId)).brief?.carriedTo).toBe(fresh);

    const first = yield* told(fresh, "run:first");
    expect(first).toContain("Goal: Open the app to the public");
    expect(first).toContain("Say little about the fork.");
    expect(first).toContain(threadId);
    expect(first).not.toContain(RULE);
    expect(first).toContain("keep my name out.");
    expect(first).toContain("Shall I write the note?");
    expect(first.match(/<\/o8_brief>/gu)).toHaveLength(1);
    // A retry of the same turn needs it again; the next turn has it in its history.
    expect(yield* told(fresh, "run:first")).toBe(first);
    expect(yield* told(fresh, "run:second")).toBe("");
  }).pipe(Effect.provide(layerWorld(world)));
});

it.effect("a struck rule stays struck when the agent writes it again, and the agent is told", () =>
  Effect.gen(function* () {
    const service = yield* BriefService.BriefService;
    yield* createChat(threadId);
    yield* service.write({ threadId, page });
    yield* service.strike({ threadId, rule: RULE, struck: true });

    const next = yield* told(threadId, "run:1");
    expect(next).toContain(`any more:\n- ${RULE}`);
    expect(yield* told(threadId, "run:2")).toBe("");

    yield* service.write({
      threadId,
      page: { ...page, rules: ["nothing collected from users, ever"] },
    });
    const { brief } = yield* service.read(threadId);
    expect(brief?.rules).toMatchObject([{ text: RULE }]);
    expect(brief?.rules[0]?.struckAt).not.toBeNull();
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("a running chat is not carried on, and a failed start leaves nothing behind", () => {
  const world = makeWorld();
  return Effect.gen(function* () {
    const service = yield* BriefService.BriefService;
    yield* createChat(threadId);
    yield* service.write({ threadId, page });

    world.launchFails = true;
    yield* Effect.flip(service.carryOn({ threadId, byOwnAgent: false }));
    expect((yield* service.read(threadId)).brief?.carriedTo).toBeNull();
    const engine = yield* Orchestrator.OrchestratorV2;
    expect((yield* engine.getThreadShell(threadId))?.settledAt).toBeNull();

    yield* turn(threadId, 1, { status: "running" });
    const busy = yield* Effect.flip(service.carryOn({ threadId, byOwnAgent: false }));
    expect(busy.message).toContain("still working");
  }).pipe(Effect.provide(layerWorld(world)));
});

it.effect("its agent hands over from a page of this turn, and what waits moves along", () => {
  const world = makeWorld();
  return Effect.gen(function* () {
    const service = yield* BriefService.BriefService;
    const engine = yield* Orchestrator.OrchestratorV2;
    yield* createChat(threadId);
    yield* service.write({ threadId, page });
    yield* turn(threadId, 1, { status: "running", asked: "Ship it" });
    const send = (id: string, text: string) =>
      engine.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make(`send:${id}`),
        threadId,
        messageId: MessageId.make(id),
        text,
        attachments: [],
        dispatchMode: { type: "queue_after_active" },
        createdBy: "user",
        creationSource: "mobile",
      });
    yield* send("one", "Then the docs");
    yield* send("two", "Then the video");
    const { runs } = yield* engine.getThreadRecords(threadId, ["runs"], {
      runStatuses: ["queued"],
    });
    yield* engine.dispatch({
      type: "queued-run.pause",
      commandId: CommandId.make("pause"),
      threadId,
      runId: runs.find(({ userMessageId }) => userMessageId === "one")!.id,
      paused: true,
    });
    for (const [number, state] of [
      [7, "open"],
      [6, "merged"],
    ] as const) {
      const pullRequest = { host: "github.com", repository: "o8-run/o8", number };
      yield* engine.dispatch({
        type: "thread.pull-request.link",
        commandId: CommandId.make(`link:${number}`),
        threadId,
        ...pullRequest,
        url: `https://github.com/o8-run/o8/pull/${number}`,
        source: "created",
      });
      yield* engine.dispatch({
        type: "thread.pull-request-link.sync",
        commandId: CommandId.make(`sync:${number}`),
        threadId,
        ...pullRequest,
        snapshot: {
          state,
          title: "Ship",
          headBranch: "ship",
          baseBranch: "main",
          isDraft: false,
          updatedAt: null,
          syncedAt: DateTime.formatIso(yield* DateTime.now),
        } as never,
        stack: null,
      });
    }

    const old = yield* Effect.flip(service.carryOn({ threadId, byOwnAgent: true }));
    expect(old.message).toContain("earlier turn");
    expect(world.launched).toEqual([]);

    yield* service.write({ threadId, page });
    const { threadId: fresh, stayed } = yield* service.carryOn({ threadId, byOwnAgent: true });
    expect(stayed).toEqual([]);
    expect(yield* waitingIn(fresh)).toEqual(["Then the docs (paused)", "Then the video"]);
    expect(yield* waitingIn(threadId)).toEqual([]);
    expect(world.handedOver).toEqual([`${threadId} to ${fresh}`]);
    const moved = yield* engine.getThreadShell(fresh);
    expect(moved?.pullRequests?.map(({ number }) => number)).toEqual([7]);

    // What another agent sends to the old chat belongs in the fresh one, until the person is back.
    expect(yield* o8ThreadInCharge(threadId)).toBe(fresh);
    expect(yield* o8ThreadInCharge(fresh)).toBe(fresh);
    expect((yield* viewOf(threadId)).fresh).toBe("moved");
    yield* TestClock.adjust("1 minute");
    yield* send("three", "One more thing here");
    expect(yield* o8ThreadInCharge(threadId)).toBe(threadId);
    expect((yield* viewOf(threadId)).fresh).toBeUndefined();
  }).pipe(Effect.provide(layerWorld(world)));
});

it.effect("a fresh chat is offered only where summaries pile up and stay long", () => {
  const world = makeWorld();
  return Effect.gen(function* () {
    yield* createChat(threadId);
    yield* summaries(12, 36_000);
    expect(yield* viewOf(threadId)).toEqual({ brief: null });
  }).pipe(Effect.provide(layerWorld(world)));
});

it.effect("the offer stays away after a not now, and follows the agent that hands over", () => {
  const world = makeWorld();
  return Effect.gen(function* () {
    const service = yield* BriefService.BriefService;
    const engine = yield* Orchestrator.OrchestratorV2;
    yield* createChat(threadId);
    yield* summaries(9, 64_000);
    expect(yield* viewOf(threadId)).toEqual({ brief: null });
    yield* summaries(3, 64_000, 9);
    expect(yield* viewOf(threadId)).toEqual({ brief: null, fresh: "offered" });

    yield* service.notNow({ threadId });
    expect(yield* viewOf(threadId)).toEqual({ brief: null });

    // Behind a job, the hand-over goes ahead of what the person queued.
    yield* turn(threadId, 1, { status: "running", asked: "Ship it" });
    yield* engine.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make("send:later"),
      threadId,
      messageId: MessageId.make("later"),
      text: "Then the docs",
      attachments: [],
      dispatchMode: { type: "queue_after_active" },
      createdBy: "user",
      creationSource: "web",
    });
    yield* service.fresh({ threadId });
    expect(yield* waitingIn(threadId)).toEqual([FRESH_MESSAGE, "Then the docs"]);
    expect((yield* viewOf(threadId)).fresh).toBe("working");
    // A second tap, from the phone say, asks nothing twice.
    yield* service.fresh({ threadId });
    expect(yield* waitingIn(threadId)).toHaveLength(2);
    expect(yield* told(threadId, "run:hand-over", FRESH_MESSAGE)).toContain("o8_brief_carry_on");

    // Taking it out of the line again is a not now, not a hand-over that failed.
    const { runs } = yield* engine.getThreadRecords(threadId, ["runs"], {
      runStatuses: ["queued"],
    });
    yield* engine.dispatch({
      type: "queued-run.cancel",
      commandId: CommandId.make("take-back"),
      threadId,
      runId: runs.find(({ userMessageId }) => userMessageId !== "later")!.id,
    });
    expect((yield* viewOf(threadId)).fresh).toBeUndefined();
  }).pipe(Effect.provide(layerWorld(world)));
});
