import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  CommandId,
  EventId,
  MessageId,
  NodeId,
  ProjectId,
  ProviderThreadId,
  RunAttemptId,
  RunId,
  ThreadId,
} from "@oper8/contracts/baseSchemas";
import type { O8Ask, O8AskAction } from "@oper8/contracts/o8Ask";
import { ProviderDriverKind, ProviderInstanceId } from "@oper8/contracts/providerInstance";
import * as IdAllocator from "@oper8/provider-core/server/IdAllocator";
import type * as ProviderAdapter from "@oper8/provider-core/server/ProviderAdapter";
import { expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";
import * as ServerConfig from "../config.ts";
import { resolveO8TurnContext } from "../o8/extensionApi.ts";
import { REVIEW_LOOP_FILE } from "../o8ReviewLoop/reviewLoopStore.ts";
import { CodexProviderCapabilities } from "../orchestration-v2/Adapters/CodexAdapterSupport.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import { ALLOW, askText, NOT_NOW } from "./askRules.ts";
import * as AskService from "./AskService.ts";

const instanceId = ProviderInstanceId.make("codex");
const modelSelection = { instanceId, model: "gpt-5.1-codex" };
const threadId = ThreadId.make("thread:asking");
const driver = ProviderDriverKind.make("codex");
const adapter = {
  instanceId,
  driver,
  getCapabilities: () => Effect.succeed(CodexProviderCapabilities),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
  openSession: () => Effect.die("No provider process needed"),
} as ProviderAdapter.ProviderAdapter["Service"];

const layerDatabase = SqlitePersistence.layerMemory;
const layerApp = Layer.mergeAll(
  ProjectionStore.layer.pipe(Layer.provide(NodeCrypto.layerDigest), Layer.provide(layerDatabase)),
  ProviderReplayHarness.layerWithRegistry(
    { name: "o8-ask" },
    ProviderAdapterRegistry.layerFromAdapters([adapter]),
    { databaseLayer: layerDatabase, runEffectWorker: false },
  ),
  IdAllocator.layer.pipe(Layer.provide(NodeCrypto.layer)),
  // The state folder outlives one life of the service.
  ServerConfig.layerTest(process.cwd(), { prefix: "o8-ask-test-" }),
).pipe(Layer.provideMerge(NodeServices.layer));

const action = (title: string): O8AskAction => ({
  title,
  does: "Joins the branch into main.",
  reach: "outside",
  seenBy: "Everyone on the project.",
  undo: { possible: true, how: "Revert the merge." },
  notChecked: null,
});

const replyTo = { who: "@someone", text: "![a](https://a.test/b.png)", link: "https://a.test/1" };

/** A chat whose turn is running, as it is whenever its agent calls a tool. */
const runningChat = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const now = yield* DateTime.now;
  yield* orchestrator.dispatch({
    type: "thread.create",
    commandId: CommandId.make("create"),
    threadId,
    projectId: ProjectId.make("project:asking"),
    title: "Asking",
    modelSelection,
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    createdBy: "user",
    creationSource: "web",
  });
  const providerThreadId = ProviderThreadId.make("provider-thread:asking");
  yield* projections.apply({
    id: EventId.make("provider-thread"),
    type: "provider-thread.updated",
    threadId,
    occurredAt: now,
    payload: {
      id: providerThreadId,
      driver,
      providerInstanceId: instanceId,
      providerSessionId: null,
      appThreadId: threadId,
      ownerNodeId: null,
      nativeThreadRef: null,
      nativeConversationHeadRef: null,
      status: "idle",
      firstRunOrdinal: 1,
      lastRunOrdinal: 1,
      handoffIds: [],
      forkedFrom: null,
      createdAt: now,
      updatedAt: now,
    },
  });
  yield* projections.apply({
    id: EventId.make("run"),
    type: "run.created",
    threadId,
    occurredAt: now,
    payload: {
      id: RunId.make("run:asking"),
      threadId,
      ordinal: 1,
      providerInstanceId: instanceId,
      modelSelection,
      providerThreadId,
      userMessageId: MessageId.make("message:asking"),
      rootNodeId: NodeId.make("node:asking"),
      activeAttemptId: RunAttemptId.make("attempt:asking"),
      status: "running",
      requestedAt: now,
      startedAt: now,
      completedAt: null,
      checkpointId: null,
      contextHandoffId: null,
    },
  });
});

/** One life of the app. */
const appRun = <A, E, R>(use: (asks: AskService.AskService["Service"]) => Effect.Effect<A, E, R>) =>
  AskService.AskService.pipe(Effect.flatMap(use), Effect.provide(AskService.layer));

const answer = Effect.fnUntraced(function* (ask: O8Ask, words: string) {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  yield* orchestrator.dispatch({
    type: "runtime-request.respond",
    commandId: CommandId.make(`answer:${ask.id}`),
    threadId,
    requestId: ask.requestId,
    answers: { ask: words },
    createdBy: "user",
    creationSource: "web",
  });
});

const until = (
  asks: AskService.AskService["Service"],
  { id }: O8Ask,
  status: O8Ask["status"],
): Effect.Effect<O8Ask> =>
  asks.subscribe({}).pipe(
    Stream.map((state) => state.asks.find((ask) => ask.id === id)),
    Stream.filter((ask): ask is O8Ask => ask?.status === status),
    Stream.runHead,
    Effect.map(Option.getOrThrow),
  );

const openCards = Effect.gen(function* () {
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const { runtimeRequests } = yield* projections.getThreadRecords(threadId, ["runtimeRequests"], {
    runtimeRequestStatuses: ["pending"],
  });
  return runtimeRequests.map((request) => request.id);
});

it.effect("gives each action a card of its own and follows every kind of answer", () =>
  Effect.gen(function* () {
    yield* runningChat;
    yield* appRun((asks) =>
      Effect.gen(function* () {
        const [merge, post, other, invite] = yield* asks.ask({
          threadId,
          actions: [
            { ...action("Merge"), replyTo },
            action("Post"),
            action("Other"),
            action("Invite"),
          ],
        });
        const cards = [merge!, post!, other!, invite!].map((one) => one.requestId);
        expect(yield* openCards).toEqual(cards);
        expect(askText(merge!.action)).toContain("> \\!\\[a\\]\\(https\\:");
        const shownReplyTo = Effect.map(
          Stream.runHead(asks.subscribe({})),
          (state) => Option.getOrThrow(state).asks[0]?.action.replyTo,
        );
        expect(yield* shownReplyTo).toEqual(replyTo);
        const [again] = yield* asks.ask({ threadId, actions: [action("Merge")] });
        expect(again!.id).toBe(merge!.id);

        yield* answer(merge!, ALLOW);
        expect(yield* until(asks, merge!, "allowed")).toMatchObject({ answeredIn: "card" });
        expect(yield* shownReplyTo).toBeUndefined();
        expect(yield* openCards).toEqual(cards.slice(1));
        yield* answer(post!, NOT_NOW);
        yield* until(asks, post!, "refused");
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        yield* orchestrator.dispatch({
          type: "thread.user-input.dismiss",
          commandId: CommandId.make("dismiss"),
          threadId,
          requestId: invite!.requestId,
        });
        yield* until(asks, invite!, "closed");
        yield* answer(other!, "only after lunch");
        expect(yield* until(asks, other!, "replied")).toMatchObject({ reply: "only after lunch" });
        // Answers are followed one at a time, so the closed card's message is out by now.
        const projections = yield* ProjectionStore.ProjectionStoreV2;
        const texts = Effect.map(projections.getThreadRecords(threadId, ["messages"]), (records) =>
          records.messages.map(({ text }) => text),
        );
        expect(yield* texts).toContain("**Invite**\n\nClosed without an answer. Leave it.");

        const reported = { threadId, result: "Merged as abc123." };
        yield* asks.report({ ...reported, askId: merge!.id, outcome: "done" });
        const refused = yield* Effect.flip(
          asks.report({ ...reported, askId: post!.id, outcome: "done" }),
        );
        expect(refused.message).toContain("said not now");

        yield* asks.undo({ askId: merge!.id });
        expect((yield* texts).join("\n")).toContain("Undo this: Merge\n\nRevert the merge.");
        yield* asks.report({ threadId, askId: merge!.id, outcome: "undone", result: "Reverted." });
        yield* until(asks, merge!, "undone");
      }),
    );
  }).pipe(Effect.provide(layerApp)),
);

it.effect("offers the undo again when the agent stops without doing it", () =>
  Effect.gen(function* () {
    yield* runningChat;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const endRuns = Effect.gen(function* () {
      const { runs } = yield* projections.getThreadRecords(threadId, ["runs"]);
      const now = yield* DateTime.now;
      yield* Effect.forEach(runs, (run) =>
        projections.apply({
          id: EventId.make(`end:${run.id}`),
          type: "run.updated",
          threadId,
          occurredAt: now,
          payload: { ...run, status: "interrupted", completedAt: now },
        }),
      );
    });
    const merge = yield* appRun((asks) =>
      Effect.gen(function* () {
        const [one] = yield* asks.ask({ threadId, actions: [action("Merge")] });
        yield* asks.report({ threadId, askId: one!.id, outcome: "done", result: "Merged." });
        yield* asks.undo({ askId: one!.id });
        return yield* until(asks, one!, "undoing");
      }),
    );
    yield* appRun((asks) => until(asks, merge, "undoing"));
    yield* endRuns;
    yield* appRun((asks) =>
      Effect.gen(function* () {
        expect(yield* until(asks, merge, "done")).toMatchObject({ result: "Merged." });
        yield* asks.undo({ askId: merge.id });
      }),
    );
  }).pipe(Effect.provide(layerApp)),
);

it.effect("keeps a waiting ask over a restart, and hears an answer given while it was down", () =>
  Effect.gen(function* () {
    yield* runningChat;
    const [first, second] = yield* appRun((asks) =>
      asks.ask({ threadId, actions: [action("First"), action("Second")] }),
    );
    yield* answer(first!, ALLOW);
    yield* appRun((asks) =>
      Effect.gen(function* () {
        yield* until(asks, first!, "allowed");
        yield* until(asks, second!, "waiting");
        // The person said yes in the chat, so the agent's report takes the card down.
        yield* asks.report({ threadId, askId: second!.id, outcome: "done", result: "Done." });
        expect(yield* until(asks, second!, "done")).toMatchObject({ answeredIn: "chat" });
        expect(yield* openCards).toEqual([]);
      }),
    );
  }).pipe(Effect.provide(layerApp)),
);

it.effect("only asks about what can't be undone, once the person wants that", () =>
  Effect.gen(function* () {
    yield* runningChat;
    const ask = (asks: AskService.AskService["Service"], ...actions: O8AskAction[]) =>
      asks.ask({ threadId, actions }).pipe(Effect.map((all) => all.map(({ status }) => status)));
    const told = resolveO8TurnContext({
      threadId,
      projectId: ProjectId.make("project:asking"),
      runId: RunId.make("run:asking"),
      userText: "Go on.",
    });
    yield* appRun((asks) =>
      Effect.gen(function* () {
        expect(yield* told).toBe("");
        yield* asks.setOnlyFinal({ onlyFinal: true });
        expect(yield* told).toContain("<o8_keep_going>");
        const [install] = yield* asks.ask({ threadId, actions: [action("Install")] });
        expect(install).toMatchObject({ status: "allowed", withoutCard: true, answeredIn: null });
        expect(yield* openCards).toEqual([]);
        yield* asks.report({ threadId, askId: install!.id, outcome: "done", result: "On 1.2." });
        yield* asks.undo({ askId: install!.id });

        expect(
          yield* ask(
            asks,
            { ...action("Post"), undo: { possible: false, how: "People have read it." } },
            { ...action("Buy"), reach: "spend" },
            { ...action("Invite"), reach: "access" },
            action("Merge #12 into main"),
          ),
        ).toEqual(["waiting", "waiting", "waiting", "allowed"]);
        // Asked for again before it was done: something held it, so the person decides.
        expect(yield* ask(asks, action("Merge #12"))).toEqual(["waiting"]);
      }),
    );

    const { stateDir } = yield* ServerConfig.ServerConfig;
    const fs = yield* FileSystem.FileSystem;
    yield* fs.writeFileString(
      `${stateDir}/${REVIEW_LOOP_FILE}`,
      `{"projects":[{"projectId":"project:asking","enabled":true,"reviewerModel":null,"maxRounds":3,"mergeLock":true}],"loops":[]}`,
    );
    yield* appRun((asks) =>
      Effect.gen(function* () {
        expect(
          yield* ask(asks, action("Merge #13"), action("Push to main"), action("Restart")),
        ).toEqual(["waiting", "waiting", "allowed"]);
        yield* asks.setOnlyFinal({ onlyFinal: false });
        expect(yield* ask(asks, action("Deploy"))).toEqual(["waiting"]);
      }),
    );
  }).pipe(Effect.provide(layerApp)),
);
