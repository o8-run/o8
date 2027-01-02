import { assert, describe, it } from "@effect/vitest";
import {
  NodeId,
  RuntimeRequestId,
  ScheduledTaskId,
  type ThreadId,
  TurnItemId,
} from "@oper8/contracts/baseSchemas";
import { ProviderInstanceId } from "@oper8/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import { Provider, Story, Thread } from "../testkit/story/Story.ts";

const codexModel = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" };
const altModel = { instanceId: ProviderInstanceId.make("codex_alt"), model: "gpt-5.5" };
const claudeModel = { instanceId: ProviderInstanceId.make("claude"), model: "claude-sonnet-4-6" };

/** A card a turn waits on: a question, or a permission. */
const asks = (threadId: ThreadId, id: string, card: "question" | "permission" = "question") => {
  const request =
    card === "question"
      ? Provider.userInputRequest(threadId, { id })
      : Provider.approvalRequest(threadId, { id, supportsFeedback: true });
  return Story.emit({
    ...request,
    build: Effect.fn("asks")(function* (turn, ctx) {
      const built = yield* request.build(turn, ctx);
      const now = yield* DateTime.now;
      const nodeId = NodeId.make(`node:${id}`);
      const requestId = RuntimeRequestId.make(id);
      const shared = {
        threadId: turn.threadId,
        runId: turn.runId,
        providerThreadId: turn.providerThreadId,
        providerTurnId: turn.providerTurnId,
        nativeItemRef: null,
        status: "waiting" as const,
        startedAt: now,
        completedAt: null,
      };
      const item = {
        ...shared,
        id: TurnItemId.make(`item:${id}`),
        nodeId,
        parentItemId: null,
        ordinal: turn.runOrdinal * 100 + 50,
        title: null,
        updatedAt: now,
        requestId,
      };
      const kind = card === "question" ? "user_input_request" : "approval_request";
      return {
        ...built,
        events: [
          {
            type: "node.updated",
            driver: turn.driver,
            node: {
              ...shared,
              id: nodeId,
              parentNodeId: turn.rootNodeId,
              rootNodeId: turn.rootNodeId,
              kind,
              countsForRun: false,
              runtimeRequestId: requestId,
              checkpointScopeId: null,
            },
          },
          {
            type: "turn_item.updated",
            driver: turn.driver,
            turnItem:
              kind === "user_input_request"
                ? {
                    ...item,
                    type: kind,
                    questions: [{ id, header: id, question: `Which ${id}?`, options: [] }],
                  }
                : { ...item, type: kind, requestKind: "command", prompt: "rm -rf build" },
          },
          ...built.events.map((event) =>
            event.type === "runtime_request.updated"
              ? { ...event, runtimeRequest: { ...event.runtimeRequest, nodeId } }
              : event,
          ),
        ],
      };
    }),
  });
};

describe("Spec: Queue and Holds", () => {
  const asksStory = Story.make({
    name: "set-aside",
    providers: { claude: { capabilities: { turns: { supportsRequestSetAside: true } } } },
  });

  it.effect("goes on past a question nobody answers, and answers it later", () => {
    const t = Thread.ref("set-aside-question");
    return asksStory(
      Story.runningTurn(t, "build the form"),
      asks(t, "color"),
      // Nothing waits behind it, so it stays a question the turn waits for.
      Story.when(Thread.setAside(t, "color")),
      Story.rejected("OrchestratorDispatchError", /No message waits/),

      Story.when(Thread.queue(t, "write the docs"), Thread.queue(t, "fix the test")),
      Story.when(Thread.setAside(t, "color")),
      Story.call(Provider.respondToRuntimeRequest, { threadId: t, setAside: /set aside/ }),
      Story.succeed(Provider.respondToRuntimeRequest),
      Story.emit(Provider.turnCompleted(t)),
      Story.turnStarts(t, "write the docs"),
      Story.projection(t, (p) => {
        assert.equal(p.runtimeRequests.find(({ id }) => id === "color")?.status, "pending");
      }),

      Story.when(Thread.respond(t, "color", { answers: { color: "Teal" } })),
      Story.runs(t, ["completed", "running", "queued", "queued"]),
      Story.emit(Provider.turnCompleted(t)),
      Story.turnStarts(t, "fix the test"),
      Story.emit(Provider.turnCompleted(t)),
      Story.turnStarts(t, /Which color\?\nTeal[\s\S]*during: “build the form”/),
    );
  });

  it.effect("sets a permission aside without ever granting it", () => {
    const t = Thread.ref("set-aside-permission");
    return asksStory(
      Story.runningTurn(t, "clean up"),
      asks(t, "remove", "permission"),
      Story.when(Thread.queue(t, "write the docs")),
      Story.when(Thread.setAside(t, "remove")),
      Story.call(Provider.respondToRuntimeRequest, {
        threadId: t,
        decision: "decline",
        setAside: /did not run/,
      }),
      Story.succeed(Provider.respondToRuntimeRequest),
      // The agent asks for the same thing again: it hears the same, and one card is enough.
      asks(t, "remove-again", "permission"),
      Story.when(Thread.setAside(t, "remove-again")),
      Story.call(Provider.respondToRuntimeRequest, { threadId: t, decision: "decline" }),
      Story.succeed(Provider.respondToRuntimeRequest),
      Story.projection(t, (p) => {
        assert.deepEqual(
          p.runtimeRequests.filter(({ status }) => status === "pending").map(({ kind }) => kind),
          ["user_input"],
        );
      }),
      // Stop ends the turn, not what the owner still has to decide.
      Story.when(Thread.stop(t)),
      Story.call(Provider.interruptTurn, { threadId: t }),
      Story.succeed(Provider.interruptTurn),
      Story.emit(Provider.turnInterrupted(t)),
      Story.when(
        Thread.respond(t, "runtime-request:set-aside:remove", {
          answers: { "set-aside-permission": "Try again" },
        }),
      ),
      Story.turnStarts(t, /Try again[\s\S]*not the permission itself/),
    );
  });

  it.effect("skips a message its owner paused, until they resume it", () => {
    const t = Thread.ref("paused-message");
    return Story.make({ name: "paused-message" })(
      Story.runningTurn(t, "active"),
      Story.when(Thread.queue(t, "first"), Thread.queue(t, "second"), Thread.queue(t, "third")),
      Story.when(Thread.pauseQueued(t, true, 0)),
      Story.emit(Provider.turnCompleted(t)),
      Story.turnStarts(t, "second"),
      Story.emit(Provider.turnFailed(t, { message: "transient 502" })),
      Story.runs(t, ["completed", "queued:held", "failed", "queued:held"]),
      // Resuming the line is not resuming the message somebody paused.
      Story.when(Thread.resumeQueue(t)),
      Story.turnStarts(t, "third"),
      Story.emit(Provider.turnCompleted(t)),
      Story.runs(t, ["completed", "queued:held", "failed", "completed"]),
      Story.when(Thread.pauseQueued(t, false, 0)),
      Story.turnStarts(t, "first"),
    );
  });

  it.effect.each(["provider_error", "usage_limit"] as const)(
    "holds a queued message after a %s failure until resumed or reset passes",
    (failureClass) => {
      const story = Story.make({ name: `queue-hold-${failureClass}` });
      const t1 = Thread.ref(`queue-hold-${failureClass}`);
      return story(
        Story.runningTurn(t1, "active"),
        Story.when(Thread.queue(t1, "queued")),
        Story.emit(
          Provider.turnFailed(t1, {
            message: "Provider failed",
            class: failureClass,
            code: "provider_failed",
            ...(failureClass === "usage_limit" ? { resetInMs: 60 * 60_000 } : {}),
          }),
        ),
        ...(failureClass === "provider_error"
          ? [
              Story.runs(t1, ["failed", "queued:held"]),
              Story.when(Thread.resumeQueue(t1)),
              Story.turnStarts(t1, "queued"),
              Story.emit(Provider.turnCompleted(t1)),
              Story.runs(t1, ["failed", "completed"]),
            ]
          : [
              Story.resumeQueuedRuns(),
              Story.runs(t1, ["failed", "queued"]),
              Story.projection(t1, (p) => {
                assert.isFalse(p.turnItems.some((item) => item.runId === p.runs[1]?.id));
              }),
              Story.when(Thread.resumeQueue(t1)),
              Story.rejected("OrchestratorDispatchError", /Continue the limited thread/),
              Story.runs(t1, ["failed", "queued"]),
            ]),
      );
    },
  );

  it.effect("releases held agent messages once a later run completes, not the user's", () => {
    const story = Story.make({ name: "queue-release-held-agent" });
    const t1 = Thread.ref("held-agent");
    return story(
      Story.runningTurn(t1, "active"),
      Story.when(
        Thread.queue(t1, "agent-issue", { createdBy: "agent", creationSource: "server" }),
        Thread.queue(t1, "user-follow-up"),
      ),
      Story.emit(Provider.turnFailed(t1, { message: "transient 502" })),
      Story.runs(t1, ["failed", "queued:held", "queued:held"]),

      // A new turn completing releases the held agent message while leaving the user's held.
      Story.when(Thread.send(t1, "tick", { createdBy: "agent", creationSource: "server" })),
      Story.turnStarts(t1, "tick"),
      Story.emit(Provider.turnCompleted(t1)),
      Story.turnStarts(t1, "agent-issue"),
      Story.emit(Provider.turnCompleted(t1)),
      Story.runs(t1, ["failed", "queued:held", "completed", "completed"]),
    );
  });

  it.effect.each(["the reset passes", "the user resumes"] as const)(
    "holds a limited provider's queue through another provider's turn until %s",
    (release) => {
      const story = Story.make({
        name: `queue-limit-switch-${release}`,
        defaultModel: codexModel,
        providers: {
          codex: { driver: "codex" },
          codex_alt: { driver: "codex" },
        },
      });
      const t1 = Thread.ref(`limit-switch-${release}`);
      return story(
        Story.when(Thread.create(t1, { modelSelection: codexModel })),
        Story.when(Thread.send(t1, "limited")),
        Story.turnStarts(t1, "limited"),
        Story.when(Thread.queue(t1, "queued-codex", { modelSelection: codexModel })),
        Story.emit(
          Provider.turnFailed(t1, {
            message: "Usage limit reached",
            class: "usage_limit",
            code: "usage_limit",
            resetInMs: 60 * 60_000,
          }),
        ),

        // A turn on another provider unloads codex and completes while codex remains limited.
        Story.when(Thread.send(t1, "alt-turn", { modelSelection: altModel })),
        Story.call(story.providers.codex.unloadThread, { threadId: t1 }),
        Story.succeed(story.providers.codex.unloadThread),
        Story.call(story.providers.codex_alt.startTurn, { threadId: t1, text: /alt-turn/ }),
        Story.succeed(story.providers.codex_alt.startTurn),
        Story.emit(Provider.turnRunning(t1)),
        Story.emit(Provider.turnCompleted(t1)),
        Story.resumeQueuedRuns(),
        Story.runs(t1, ["failed", "queued", "completed"]),

        ...(release === "the reset passes"
          ? [Story.advance("61 minutes"), Story.resumeQueuedRuns()]
          : [
              Story.when(Thread.resumeQueue(t1)),
              Story.call(story.providers.codex_alt.unloadThread, { threadId: t1 }),
              Story.succeed(story.providers.codex_alt.unloadThread),
            ]),
        Story.call(story.providers.codex.startTurn, { threadId: t1, text: /queued-codex/ }),
        Story.succeed(story.providers.codex.startTurn),
        Story.emit(Provider.turnRunning(t1)),
        Story.emit(Provider.turnCompleted(t1)),
        Story.runs(t1, ["failed", "completed", "completed"]),
      );
    },
  );

  it.effect(
    "starts queued agent and scheduled deliveries on a model selection set while they waited",
    () => {
      const picked = { ...codexModel, model: "gpt-5.5" };
      const story = Story.make({
        name: "queue-later-model-pick",
        defaultModel: codexModel,
        providers: {
          codex: { driver: "codex" },
          codex_alt: { driver: "codex" },
        },
      });
      const t1 = Thread.ref("later-pick-agent");
      const t2 = Thread.ref("later-pick-scheduled");
      return story(
        // Agent message with no explicit model inherits the selection picked while waiting.
        Story.runningTurn(t1, "active"),
        Story.when(Thread.queue(t1, "agent msg", { createdBy: "agent", creationSource: "mcp" })),
        Story.when(Thread.setModel(t1, picked)),
        Story.emit(Provider.turnCompleted(t1)),
        Story.call(story.providers.codex.applyModelSelection, { threadId: t1 }),
        Story.succeed(story.providers.codex.applyModelSelection),
        Story.call(story.providers.codex.startTurn, { threadId: t1, text: /agent msg/ }),
        Story.succeed(story.providers.codex.startTurn),
        Story.emit(Provider.turnRunning(t1)),
        Story.emit(Provider.turnCompleted(t1)),
        Story.projection(t1, (p) => {
          assert.deepEqual(p.runs[1]?.modelSelection, picked);
          assert.deepEqual(p.thread.modelSelection, picked);
        }),

        // Scheduled task delivery follows a provider/model change made while the queue was held.
        Story.runningTurn(t2, "busy"),
        Story.when(
          Thread.queue(t2, "scheduled prompt", {
            scheduledTaskId: ScheduledTaskId.make("task:later-pick"),
          }),
        ),
        Story.when(Thread.stop(t2)),
        Story.call(story.providers.codex.interruptTurn, { threadId: t2 }),
        Story.succeed(story.providers.codex.interruptTurn),
        Story.emit(Provider.turnInterrupted(t2)),
        Story.when(Thread.setModel(t2, altModel)),
        Story.when(Thread.resumeQueue(t2)),
        Story.call(story.providers.codex.unloadThread, { threadId: t2 }),
        Story.succeed(story.providers.codex.unloadThread),
        Story.call(story.providers.codex_alt.startTurn, {
          threadId: t2,
          text: /scheduled prompt/,
        }),
        Story.succeed(story.providers.codex_alt.startTurn),
        Story.emit(Provider.turnRunning(t2)),
        Story.emit(Provider.turnCompleted(t2)),
        Story.projection(t2, (p) => {
          assert.deepEqual(p.runs[1]?.modelSelection, altModel);
          assert.equal(p.thread.providerInstanceId, altModel.instanceId);
        }),
      );
    },
  );

  const usageLimitReached = {
    message: "Usage limit reached",
    class: "usage_limit",
    code: "usage_limit",
    resetInMs: 60 * 60_000,
  } as const;

  it.effect.each(["after", "before"] as const)(
    "holds the queue behind a rewound usage-limited turn for an edit sent %s the rewind ends",
    (sent) => {
      const story = Story.make({ name: `queue-limit-rewind-${sent}` });
      const t1 = Thread.ref(`limit-rewind-${sent}`);
      const sendEdit = Story.when(Thread.send(t1, "edited prompt"));
      return story(
        Story.runningTurn(t1, "limited"),
        Story.when(Thread.queue(t1, "follow-up")),
        Story.emit(Provider.turnFailed(t1, usageLimitReached)),
        Story.when(Thread.rollback(t1, 0, { restoreFiles: false })),
        Story.call(Provider.rollbackThread, { threadId: t1 }),
        ...(sent === "before"
          ? [sendEdit, Story.succeed(Provider.rollbackThread)]
          : [
              Story.succeed(Provider.rollbackThread),
              Story.advance("61 minutes"),
              Story.resumeQueuedRuns(),
              Story.runs(t1, ["rolled_back", "queued:held"]),
              sendEdit,
            ]),
        Story.turnStarts(t1, "edited prompt"),
        Story.emit(Provider.turnCompleted(t1)),
        Story.turnStarts(t1, "follow-up"),
        Story.emit(Provider.turnCompleted(t1)),
      );
    },
  );

  it.effect("drains a prompt sent after Send now while a usage-limited turn rewinds", () => {
    const story = Story.make({
      name: "queue-limit-rewind-send-now",
      defaultModel: codexModel,
      providers: { codex: { driver: "codex" }, claude: { driver: "claudeAgent" } },
    });
    const { codex, claude } = story.providers;
    const t1 = Thread.ref("limit-rewind-send-now");
    return story(
      Story.runningTurn(t1, "limited"),
      Story.when(Thread.queue(t1, "plain follow-up")),
      Story.when(Thread.queue(t1, "claude follow-up", { modelSelection: claudeModel })),
      Story.emit(Provider.turnFailed(t1, usageLimitReached)),
      Story.when(Thread.rollback(t1, 0, { restoreFiles: false })),
      Story.call(codex.rollbackThread, { threadId: t1 }),
      Story.when(Thread.startQueued(t1, 1)),
      Story.when(Thread.send(t1, "fresh prompt")),
      Story.succeed(codex.rollbackThread),
      Story.call(codex.unloadThread, { threadId: t1 }),
      Story.succeed(codex.unloadThread),
      Story.turnStarts(t1, "claude follow-up", { provider: claude }),
      Story.emit(Provider.turnCompleted(t1)),
      // Neither waits for a second send or Resume. A message that named no model follows the thread.
      Story.turnStarts(t1, "plain follow-up", { provider: claude }),
      Story.emit(Provider.turnCompleted(t1)),
      Story.turnStarts(t1, "fresh prompt", { provider: claude }),
      Story.emit(Provider.turnCompleted(t1)),
    );
  });

  it.effect.each([
    { outcome: "sends the queued message after the limit", name: "once" },
    { outcome: "sends the queued message after the limit, asked twice,", name: "twice" },
    { outcome: "keeps a later Stop's hold", name: "stopped" },
  ] as const)("$outcome when the rewind fails", ({ name }) => {
    const stopped = name === "stopped";
    const story = Story.make({
      name: `queue-limit-rewind-fails-${name}`,
      expectedFailedEffects: ["provider-thread.rollback"],
    });
    const t1 = Thread.ref(`limit-rewind-fails-${name}`);
    const failedAttempt = [
      Story.call(Provider.rollbackThread, { threadId: t1 }),
      Story.fail(Provider.rollbackThread, Provider.rollbackError("rewind failed")),
      Story.advance("5 minutes"),
    ];
    return story(
      Story.runningTurn(t1, "limited"),
      Story.when(Thread.queue(t1, "follow-up")),
      Story.emit(Provider.turnFailed(t1, usageLimitReached)),
      Story.when(Thread.rollback(t1, 0, { restoreFiles: false })),
      Story.runs(t1, ["failed", "queued:held"]),
      ...(stopped ? [Story.when(Thread.stop(t1))] : []),
      ...(name === "twice" ? [Story.when(Thread.rollback(t1, 0, { restoreFiles: false }))] : []),
      // The effect worker gives up after five attempts, for each request.
      ...Array.from({ length: name === "twice" ? 10 : 5 }, () => failedAttempt).flat(),
      Story.runs(t1, ["failed", stopped ? "queued:held" : "queued"]),
      Story.advance("61 minutes"),
      // The automatic continuation is an agent's message, which releases no hold on a user's.
      Story.when(Thread.send(t1, "continue", { createdBy: "agent", creationSource: "server" })),
      Story.turnStarts(t1, "continue"),
      Story.emit(Provider.turnCompleted(t1)),
      ...(stopped
        ? [Story.runs(t1, ["failed", "queued:held", "completed"])]
        : [Story.turnStarts(t1, "follow-up"), Story.emit(Provider.turnCompleted(t1))]),
    );
  });

  it.effect("places held queued messages after a continuation that started first", () => {
    const story = Story.make({ name: "queue-continuation-order" });
    const t1 = Thread.ref("continuation-order");
    return story(
      Story.runningTurn(t1, "active"),
      Story.when(Thread.queue(t1, "first-queued"), Thread.queue(t1, "second-queued")),
      Story.when(Thread.stop(t1)),
      Story.call(Provider.interruptTurn, { threadId: t1 }),
      Story.succeed(Provider.interruptTurn),
      Story.emit(Provider.turnInterrupted(t1)),
      Story.runs(t1, ["interrupted", "queued:held", "queued:held"]),

      Story.when(Thread.send(t1, "continue")),
      Story.turnStarts(t1, "continue"),
      Story.when(Thread.resumeQueue(t1)),
      Story.emit(Provider.turnCompleted(t1)),
      Story.turnStarts(t1, "first-queued"),
      Story.emit(Provider.turnCompleted(t1)),
      Story.turnStarts(t1, "second-queued"),
      Story.emit(Provider.turnCompleted(t1)),
      Story.projection(t1, (p) => {
        const texts = p.runs.map(
          (run) => p.messages.find((msg) => msg.id === run.userMessageId)?.text,
        );
        assert.deepEqual(texts, ["active", "continue", "first-queued", "second-queued"]);
        const ordinals = p.runs.map((run) => run.ordinal);
        assert.deepEqual(
          ordinals,
          ordinals.toSorted((a, b) => a - b),
        );
      }),
    );
  });

  it.effect(
    "rejects moving a queued message ahead of a wake notification and starts wakes behind a failure",
    () => {
      const story = Story.make({ name: "queue-wake-ordering" });
      const t1 = Thread.ref("wake-ordering");
      return story(
        Story.runningTurn(t1, "active"),
        Story.when(
          Thread.queue(t1, "provider-wake", {
            createdBy: "agent",
            creationSource: "provider",
            notification: {
              source: { kind: "background_task" },
              outcome: "updated",
              summary: "Background activity updated",
            },
          }),
          Thread.queue(t1, "queued-user"),
        ),
        // Wake notifications stay ahead of user-queued messages.
        Story.when(Thread.reorderQueued(t1, 1, 0)),
        Story.rejected("OrchestratorDispatchError", /cannot be reordered ahead/),

        // When the active run fails, the provider wake still starts while the user's message is held.
        Story.emit(Provider.turnFailed(t1, { message: "HTTP 502" })),
        Story.turnStarts(t1, "provider-wake"),
        Story.emit(Provider.turnCompleted(t1)),
        Story.runs(t1, ["failed", "completed", "queued:held"]),
      );
    },
  );

  it.effect("edits, re-targets provider/model, and removes queued runs", () => {
    const story = Story.make({
      name: "queue-edit-remove",
      defaultModel: claudeModel,
      providers: {
        claude: { driver: "claudeAgent" },
        codex: { driver: "codex" },
        codex_alt: { driver: "codex" },
      },
    });
    const t1 = Thread.ref("queue-edit");
    const editedSelection = {
      ...altModel,
      options: [
        { id: "reasoningEffort", value: "medium" },
        { id: "fastMode", value: true },
      ],
    };
    return story(
      Story.when(Thread.create(t1, { modelSelection: claudeModel })),
      Story.when(Thread.send(t1, "active")),
      Story.call(story.providers.claude.startTurn, { threadId: t1, text: "active" }),
      Story.succeed(story.providers.claude.startTurn),
      Story.emit(Provider.turnRunning(t1)),
      Story.when(
        Thread.queue(t1, "original", { modelSelection: codexModel }),
        Thread.queue(t1, "to-remove", { modelSelection: codexModel }),
      ),

      Story.when(
        Thread.editQueued(t1, 0, {
          text: "edited prompt",
          modelSelection: editedSelection,
        }),
      ),
      Story.when(Thread.cancelQueued(t1, 1)),
      Story.projection(t1, (p) => {
        const edited = p.runs[1]!;
        const cancelled = p.runs[2]!;
        assert.deepEqual(edited.modelSelection, editedSelection);
        assert.equal(cancelled.status, "cancelled");
        assert.isFalse(
          p.visibleTurnItems.some(
            (row) => row.item.type === "user_message" && row.item.runId === cancelled.id,
          ),
        );
      }),

      Story.emit(Provider.turnCompleted(t1)),
      Story.call(story.providers.claude.unloadThread, { threadId: t1 }),
      Story.succeed(story.providers.claude.unloadThread),
      Story.call(story.providers.codex_alt.startTurn, {
        threadId: t1,
        text: /edited prompt/,
      }),
      Story.succeed(story.providers.codex_alt.startTurn),
      Story.emit(Provider.turnRunning(t1)),
      Story.emit(Provider.turnCompleted(t1)),
      Story.runs(t1, ["completed", "completed", "cancelled"]),
    );
  });

  it.effect("Send now releases a held message when it skips an agent's compaction", () => {
    const story = Story.make({ name: "send-now-held-over-compaction" });
    const t1 = Thread.ref("held-over-compaction");
    return story(
      Story.runningTurn(t1, "active"),
      Story.when(Thread.queue(t1, "follow-up")),
      Story.emit(Provider.turnFailed(t1, { message: "HTTP 502" })),
      Story.runs(t1, ["failed", "queued:held"]),

      Story.when(Thread.send(t1, "/compact", { createdBy: "agent", creationSource: "mcp" })),
      Story.call(Provider.compactThread, { threadId: t1 }),
      Story.succeed(Provider.compactThread),
      Story.emit(Provider.turnRunning(t1)),

      Story.when(Thread.promoteQueued(t1, 0)),
      Story.call(Provider.interruptTurn, { threadId: t1 }),
      Story.succeed(Provider.interruptTurn),
      Story.emit(Provider.turnInterrupted(t1)),
      Story.turnStarts(t1, "follow-up"),
      Story.emit(Provider.turnCompleted(t1)),
      Story.runs(t1, ["failed", "interrupted", "completed"]),
    );
  });

  it.effect("Send now releases a held command to run after an agent's turn", () => {
    const story = Story.make({ name: "send-now-held-command" });
    const t1 = Thread.ref("held-command");
    return story(
      Story.runningTurn(t1, "active"),
      Story.when(Thread.queue(t1, "/compact"), Thread.queue(t1, "still held")),
      Story.emit(Provider.turnFailed(t1, { message: "HTTP 502" })),
      Story.runs(t1, ["failed", "queued:held", "queued:held"]),

      Story.when(Thread.send(t1, "agent work", { createdBy: "agent", creationSource: "mcp" })),
      Story.turnStarts(t1, /agent work/),
      Story.when(Thread.promoteQueued(t1, 0)),
      Story.runs(t1, ["failed", "queued", "queued:held", "running"]),
      Story.emit(Provider.turnCompleted(t1)),
      Story.call(Provider.compactThread, { threadId: t1 }),
      Story.succeed(Provider.compactThread),
      Story.emit(Provider.turnRunning(t1)),
      Story.emit(Provider.turnCompleted(t1)),
      Story.runs(t1, ["failed", "queued:held", "completed", "completed"]),
    );
  });

  it.effect.each(["disabled", "limited"] as const)(
    "Send now keeps a %s provider's command held, so other held work still runs",
    (reason) => {
      const story = Story.make({
        name: `send-now-held-${reason}`,
        defaultModel: codexModel,
        providers: {
          codex: { driver: "codex" },
          codex_alt: { driver: "codex", enabled: reason !== "disabled" },
        },
      });
      const { codex, codex_alt: alt } = story.providers;
      const t1 = Thread.ref(`held-${reason}`);
      const earlier = reason === "limited" ? (["failed"] as const) : [];
      return story(
        Story.when(
          Thread.create(t1, { modelSelection: reason === "limited" ? altModel : codexModel }),
        ),
        ...(reason === "limited"
          ? [
              Story.when(Thread.send(t1, "limited")),
              Story.turnStarts(t1, "limited"),
              Story.emit(
                Provider.turnFailed(t1, {
                  message: "Usage limit reached",
                  class: "usage_limit",
                  code: "usage_limit",
                  resetInMs: 60 * 60_000,
                }),
              ),
            ]
          : []),
        Story.when(Thread.send(t1, "active", { modelSelection: codexModel })),
        ...(reason === "limited"
          ? [Story.call(alt.unloadThread, { threadId: t1 }), Story.succeed(alt.unloadThread)]
          : []),
        Story.call(codex.startTurn, { threadId: t1, text: /active/ }),
        Story.succeed(codex.startTurn),
        Story.emit(Provider.turnRunning(t1)),
        Story.when(
          Thread.queue(t1, "agent-issue", {
            createdBy: "agent",
            creationSource: "server",
            modelSelection: codexModel,
          }),
          Thread.queue(t1, "/compact", { modelSelection: altModel }),
        ),
        Story.emit(Provider.turnFailed(t1, { message: "HTTP 502" })),
        Story.runs(t1, [...earlier, "failed", "queued:held", "queued:held"]),

        Story.when(
          Thread.send(t1, "tick", {
            createdBy: "agent",
            creationSource: "server",
            modelSelection: codexModel,
          }),
        ),
        Story.turnStarts(t1, /tick/),
        Story.when(Thread.promoteQueued(t1, 1)),
        Story.rejected(
          "OrchestratorDispatchError",
          reason === "disabled" ? /is disabled for this project/ : /Continue the limited thread/,
        ),
        Story.emit(Provider.turnCompleted(t1)),
        Story.turnStarts(t1, "agent-issue"),
        Story.emit(Provider.turnCompleted(t1)),
        Story.runs(t1, [...earlier, "failed", "queued:held", "completed", "completed"]),
      );
    },
  );

  it.effect("Send now starts only the held message whose target turn just ended", () => {
    const story = Story.make({ name: "send-now-held-after-target-ended" });
    const t1 = Thread.ref("held-after-target-ended");
    return story(
      Story.runningTurn(t1, "active"),
      Story.when(Thread.queue(t1, "follow-up"), Thread.queue(t1, "still held")),
      Story.emit(Provider.turnFailed(t1, { message: "HTTP 502" })),
      Story.when(Thread.send(t1, "agent work", { createdBy: "agent", creationSource: "mcp" })),
      Story.turnStarts(t1, /agent work/),
      Story.emit(Provider.turnCompleted(t1)),
      Story.runs(t1, ["failed", "queued:held", "queued:held", "completed"]),
      Story.when(Thread.promoteQueued(t1, 0)),
      Story.turnStarts(t1, "follow-up"),
      Story.emit(Provider.turnCompleted(t1)),
      Story.runs(t1, ["failed", "queued:held", "completed", "completed"]),
    );
  });

  it.effect.each(["misses the turn", "is declined", "waits on an ended turn"] as const)(
    "Send now still runs a held message next when its steer %s",
    (outcome) => {
      const story = Story.make({ name: "send-now-held-steer" });
      const t1 = Thread.ref("held-steer");
      return story(
        Story.runningTurn(t1, "active"),
        Story.when(Thread.queue(t1, "follow-up"), Thread.queue(t1, "still held")),
        Story.emit(Provider.turnFailed(t1, { message: "HTTP 502" })),
        Story.runs(t1, ["failed", "queued:held", "queued:held"]),
        Story.when(Thread.send(t1, "agent work", { createdBy: "agent", creationSource: "mcp" })),
        Story.turnStarts(t1, /agent work/),
        ...(outcome === "waits on an ended turn"
          ? [
              Story.emit(Provider.turnCompletedSnapshot(t1)),
              Story.when(Thread.promoteQueued(t1, 0)),
              Story.emit(Provider.turnCompleted(t1)),
            ]
          : [
              Story.when(Thread.promoteQueued(t1, 0)),
              Story.call(Provider.steerTurn, { threadId: t1, text: /follow-up/ }),
              ...(outcome === "is declined"
                ? [
                    Story.fail(Provider.steerTurn, Provider.steerDeclined()),
                    Story.emit(Provider.turnCompleted(t1)),
                  ]
                : [
                    Story.emit(Provider.turnCompleted(t1)),
                    Story.fail(Provider.steerTurn, Provider.steerError("turn already completed")),
                  ]),
            ]),
        Story.turnStarts(t1, /follow-up/),
        Story.emit(Provider.turnCompleted(t1)),
        Story.projection(t1, (p) =>
          assert.deepEqual(
            p.runs.flatMap((run) => (run.status === "queued" ? [run.queueHeld] : [])),
            [true],
          ),
        ),
      );
    },
  );
});
