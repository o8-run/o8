/**
 * oper8's Brief. The agent writes the page, the person can strike a rule on it, and a fresh chat
 * in the same folder can carry on from it. A page or a changed rule reaches the agent with the
 * next message, so nothing here starts a turn of its own except what the person asks for.
 */
import { CommandId, MessageId, type RunId, ThreadId } from "@oper8/contracts/baseSchemas";
import {
  O8BriefError,
  type O8BriefPage,
  type O8BriefStrikeInput,
  type O8BriefThreadInput,
  type O8BriefView,
  type O8FreshStart,
} from "@oper8/contracts/o8Brief";
import type { O8NextSteps } from "@oper8/contracts/o8StartPage";
import {
  isDelegatedAppThread,
  type OrchestrationV2ThreadShell,
} from "@oper8/contracts/orchestrationV2";
import { randomUuidV4 } from "@oper8/provider-core/server/randomUuid";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerConfig from "../config.ts";
import { registerO8ThreadInCharge, registerO8TurnContextResolver } from "../o8/extensionApi.ts";
import { makeJsonStore } from "../o8/jsonStore.ts";
import { personSaid } from "../o8OwnWords/personSaid.ts";
import { describe } from "../o8ReviewLoop/reviewLoopRules.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ThreadLaunch from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import { messageWaitingInLine } from "../orchestration-v2/QueuedRunOrder.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import {
  briefOf,
  BRIEFS_FILE,
  BriefState,
  carriedPage,
  CARRY_ON_MESSAGE,
  laterChats,
  nextStepsOf,
  type SavedBrief,
  strikeRule,
  toClient,
  UPDATE_MESSAGE,
  untoldText,
  withBrief,
  withoutBrief,
  WRITE_MESSAGE,
  writePage,
} from "./briefRules.ts";
import {
  FRESH_INSTRUCTIONS,
  FRESH_MESSAGE,
  type FreshAnswer,
  isFull,
  QUIET_MS,
  SUMMARIES_READ,
  type Summary,
  withAnswer,
} from "./freshRules.ts";
import { moveAlong, waitsForAnAnswer } from "./moveAlong.ts";

export class BriefService extends Context.Service<
  BriefService,
  {
    readonly subscribe: (input: O8BriefThreadInput) => Stream.Stream<O8BriefView>;
    /** What comes next in every chat that has a brief. */
    readonly nextSteps: Stream.Stream<O8NextSteps>;
    readonly read: (threadId: ThreadId) => Effect.Effect<O8BriefView>;
    /** The agent's page, with what the person struck kept. */
    readonly write: (input: {
      readonly threadId: ThreadId;
      readonly page: O8BriefPage;
    }) => Effect.Effect<O8BriefView, O8BriefError>;
    readonly strike: (input: O8BriefStrikeInput) => Effect.Effect<O8BriefView, O8BriefError>;
    /** The person wants the page written, or brought up to date: its agent is told to. */
    readonly request: (input: O8BriefThreadInput) => Effect.Effect<{}, O8BriefError>;
    /** Starts a fresh chat from the page and settles this one. */
    readonly carryOn: (input: {
      readonly threadId: ThreadId;
      /** Its own agent asked, so this chat's turn is still running. */
      readonly byOwnAgent: boolean;
    }) => Effect.Effect<
      {
        readonly threadId: ThreadId;
        /** What could not move along, in words. */
        readonly stayed: ReadonlyArray<string>;
      },
      O8BriefError
    >;
    /** The person wants a full chat to go on in a fresh one: its agent hands over first. */
    readonly fresh: (input: O8BriefThreadInput) => Effect.Effect<{}, O8BriefError>;
    /** The person doesn't want to hear about a fresh chat here for now. */
    readonly notNow: (input: O8BriefThreadInput) => Effect.Effect<{}, O8BriefError>;
  }
>()("oper8/o8Brief/BriefService") {}

const refuse = (message: string) => new O8BriefError({ message });
const isRefusal = Schema.is(O8BriefError);
const asRefusal = (cause: unknown) => (isRefusal(cause) ? cause : refuse(describe(cause)));

const view = (brief: SavedBrief | null, fresh: O8FreshStart | null = null): O8BriefView => ({
  brief: brief === null ? null : toClient(brief),
  ...(fresh === null ? {} : { fresh }),
});

const LAST_ASKED = 5;
/** Some of the newest were sent by the app in the person's name, and are left out. */
const LAST_READ = 20;
const FINISHED = new Set(["completed", "failed", "cancelled", "interrupted"]);

const make = Effect.gen(function* () {
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const store = yield* makeJsonStore<BriefState, unknown>({
    stateDir,
    fileName: BRIEFS_FILE,
    schema: BriefState,
    empty: { briefs: [] },
  });
  const threads = yield* ThreadManagement.ThreadManagementService;
  const launches = yield* ThreadLaunch.ThreadLaunchService;
  const engine = yield* Orchestrator.OrchestratorV2;
  const schedules = yield* ScheduledTaskService.ScheduledTaskService;
  const sql = yield* SqlClient.SqlClient;

  const nowIso = Effect.map(DateTime.now, DateTime.formatIso);

  const chatOf = Effect.fn("O8Brief.chatOf")(function* (threadId: ThreadId) {
    const shell = yield* threads.getThreadShell(threadId);
    if (shell === null) return yield* refuse("This chat is no longer here.");
    if (isDelegatedAppThread(shell)) {
      return yield* refuse(
        "An agent runs this chat. The brief belongs to the chat that started it.",
      );
    }
    return shell;
  });

  /** Changes one chat's brief from what it is at that moment, and returns it as saved. */
  const change = Effect.fn("O8Brief.change")(function* (
    threadId: ThreadId,
    to: (brief: SavedBrief | null) => Effect.Effect<SavedBrief, O8BriefError>,
  ) {
    let saved: SavedBrief | null = null;
    yield* store
      .modify((state) => {
        const before = briefOf(state, threadId);
        return Effect.map(to(before), (next) => {
          saved = next;
          return next === before ? state : withBrief(state, next);
        });
      })
      .pipe(Effect.mapError(asRefusal));
    return saved as SavedBrief | null;
  });

  const existing = (brief: SavedBrief | null) =>
    brief === null ? Effect.fail(refuse("This chat has no brief yet.")) : Effect.succeed(brief);

  const write: BriefService["Service"]["write"] = Effect.fn("O8Brief.write")(function* ({
    threadId,
    page,
  }) {
    const { activeRunId: runId } = yield* chatOf(threadId);
    const at = yield* nowIso;
    return view(
      yield* change(threadId, (before) =>
        Effect.succeed(writePage({ before, threadId, page, at, runId })),
      ),
    );
  }, Effect.mapError(asRefusal));

  const strike: BriefService["Service"]["strike"] = Effect.fn("O8Brief.strike")(function* ({
    threadId,
    rule,
    struck,
  }) {
    const at = yield* nowIso;
    return view(
      yield* change(threadId, (before) =>
        Effect.flatMap(existing(before), (brief) => {
          const next = strikeRule(brief, { rule, struck, at });
          return next === null
            ? Effect.fail(refuse("The brief changed. That rule is no longer on it."))
            : Effect.succeed(next);
        }),
      ),
    );
  });

  const request: BriefService["Service"]["request"] = Effect.fn("O8Brief.request")(function* ({
    threadId,
  }) {
    const shell = yield* chatOf(threadId);
    const brief = briefOf(yield* store.get, threadId);
    const key = `o8-brief:${yield* randomUuidV4}`;
    yield* threads.sendToThread({
      projectId: shell.projectId,
      threadId,
      commandId: CommandId.make(`command:${key}`),
      messageId: MessageId.make(`message:${key}`),
      text: brief === null ? WRITE_MESSAGE : UPDATE_MESSAGE,
      attachments: [],
      mode: "auto",
      createdBy: "user",
      creationSource: "web",
    });
    return {};
  }, Effect.mapError(asRefusal));

  const launchFrom = (
    shell: OrchestrationV2ThreadShell,
    threadId: ThreadId,
    key: string,
    byOwnAgent: boolean,
  ) =>
    launches.launch({
      commandId: CommandId.make(`command:${key}`),
      threadId,
      projectId: shell.projectId,
      title: shell.title,
      titleRenamed: true,
      modelSelection: shell.modelSelection,
      runtimeMode: shell.runtimeMode,
      interactionMode: shell.interactionMode,
      ...(shell.toolOverrides === undefined ? {} : { toolOverrides: shell.toolOverrides }),
      ...(shell.group == null ? {} : { group: shell.group }),
      // Without it, work another computer started would lose the limits of that computer's link.
      ...(shell.linkOrigin === undefined ? {} : { linkOrigin: shell.linkOrigin }),
      workspaceStrategy:
        shell.worktreePath === null
          ? { type: "root" }
          : {
              type: "existing_worktree",
              worktreePath: shell.worktreePath,
              ...(shell.branch === null ? {} : { branch: shell.branch }),
            },
      initialMessage: {
        messageId: MessageId.make(`message:${key}`),
        text: CARRY_ON_MESSAGE,
        attachments: [],
      },
      createdBy: "user",
      creationSource: byOwnAgent ? "mcp" : "web",
    });

  /** The newest messages the person wrote here and the last answer they got, as they stand. */
  const lastWordsIn = Effect.fn("O8Brief.lastWordsIn")(function* (
    shell: OrchestrationV2ThreadShell,
  ) {
    const asked = yield* sql<{ readonly id: string; readonly text: string | null }>`
      SELECT message.message_id AS "id", json_extract(message.payload_json, '$.text') AS "text"
      FROM orchestration_v2_projection_messages AS message
      LEFT JOIN orchestration_v2_projection_runs AS run ON run.run_id = message.run_id
      WHERE message.thread_id = ${shell.id} AND message.role = 'user'
        AND json_extract(message.payload_json, '$.createdBy') = 'user'
        AND json_extract(message.payload_json, '$.scheduledTaskId') IS NULL
        AND json_extract(message.payload_json, '$.linkedSender') IS NULL
        -- One that still waits moves along by itself, and one taken back was never said.
        AND (run.run_id IS NULL OR json_extract(run.payload_json, '$.startedAt') IS NOT NULL)
      ORDER BY message.created_at DESC, message.message_id DESC
      LIMIT ${LAST_READ}
    `;
    const [answer] = yield* sql<{ readonly text: string }>`
      SELECT json_extract(payload_json, '$.text') AS "text"
      FROM orchestration_v2_projection_messages
      WHERE thread_id = ${shell.id} AND role = 'assistant'
        AND (run_id IS NULL OR run_id <> ${shell.activeRunId ?? ""})
        AND trim(coalesce(json_extract(payload_json, '$.text'), '')) <> ''
      ORDER BY created_at DESC, message_id DESC
      LIMIT 1
    `;
    return {
      asked: asked
        .flatMap(({ id, text }) => {
          const said = personSaid({ id, text: text ?? "" })?.trim() ?? "";
          return said === "" || said === FRESH_MESSAGE ? [] : [said];
        })
        .slice(0, LAST_ASKED)
        .toReversed(),
      reply: answer?.text.trim() ?? null,
    };
  });

  /** Two agents in one folder would write over each other, and what still runs here can't move. */
  const readyToCarryOn = Effect.fn("O8Brief.readyToCarryOn")(function* (
    shell: OrchestrationV2ThreadShell,
    brief: SavedBrief,
    byOwnAgent: boolean,
  ) {
    const running =
      (shell.pendingBackgroundTasks ?? []).length > 0 || (shell.runningSubagentCount ?? 0) > 0;
    if (!byOwnAgent) {
      if (shell.activeRunId !== null) {
        return yield* refuse("The agent is still working. Let it finish, or stop it first.");
      }
      if (running) {
        return yield* refuse("This chat still runs work in the background. Let it finish first.");
      }
      if (shell.pendingRuntimeRequest !== null) {
        return yield* refuse("There is still an open question in this chat. Answer it first.");
      }
      return;
    }
    if (running) {
      return yield* refuse(
        "Something you started still runs in the background. Finish or stop it first, helpers too.",
      );
    }
    if (shell.pendingRuntimeRequest !== null) {
      return yield* refuse(
        "You still have an open question or yes-card here. Take it back with `o8_ask_report`, put it under `left`, then carry on.",
      );
    }
    if (yield* waitsForAnAnswer(threads, shell.id)) {
      return yield* refuse(
        "An answer for you still waits in line here, from a helper or a pull request. End your turn, take it in when it comes, then carry on.",
      );
    }
    if (brief.writtenIn == null || brief.writtenIn !== shell.activeRunId) {
      return yield* refuse(
        "The page is from an earlier turn. Write it again with `o8_brief` from what you check now, then carry on.",
      );
    }
  });

  const carryOn: BriefService["Service"]["carryOn"] = Effect.fn("O8Brief.carryOn")(function* ({
    threadId,
    byOwnAgent,
  }) {
    const shell = yield* chatOf(threadId);
    const brief = yield* existing(briefOf(yield* store.get, threadId));
    yield* readyToCarryOn(shell, brief, byOwnAgent);
    const lastWords = yield* lastWordsIn(shell);
    const key = `o8-brief:${yield* randomUuidV4}`;
    const fresh = ThreadId.make(`thread:${key}`);
    // Saved before the launch, whose first message already carries it.
    yield* change(fresh, () => Effect.succeed(carriedPage(brief, fresh, lastWords)));
    yield* launchFrom(shell, fresh, key, byOwnAgent).pipe(
      Effect.tapError(() =>
        store
          .modify((state) => Effect.succeed(withoutBrief(state, fresh)))
          .pipe(Effect.ignore({ log: true })),
      ),
    );
    const carriedAt = yield* nowIso;
    yield* change(threadId, (before) =>
      Effect.map(existing(before), (now) => ({ ...now, carriedTo: fresh, carriedAt })),
    );
    const stayed = yield* moveAlong({ threads, schedules, from: shell, to: fresh, key });
    // The work has moved on, so the old chat leaves the list of open ones. It stays readable.
    yield* threads
      .closeThread({
        action: "settle",
        threadId,
        commandId: CommandId.make(`command:${key}:settle`),
        byOwnAgent,
      })
      .pipe(Effect.ignoreCause({ log: true }));
    return { threadId: fresh, stayed };
  }, Effect.mapError(asRefusal));

  /** A chat the person went back to and wrote in since is its own again. */
  const inCharge = Effect.fn("O8Brief.inCharge")(function* (threadId: ThreadId) {
    let newest = threadId;
    for (const later of laterChats(yield* store.get, threadId)) {
      const before = yield* threads.getThreadShell(newest);
      const wroteAt = before?.latestUserAuthoredMessageAt;
      if (wroteAt != null && DateTime.formatIso(wroteAt) > later.since) break;
      const shell = yield* threads.getThreadShell(later.threadId);
      if (shell === null || shell.archivedAt !== null || shell.deletedAt !== null) break;
      newest = later.threadId;
    }
    return newest;
  });
  const unregisterInCharge = registerO8ThreadInCharge((threadId) =>
    inCharge(threadId).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("oper8 could not look up a newer chat", { cause }).pipe(
          Effect.as(threadId),
        ),
      ),
    ),
  );
  yield* Effect.addFinalizer(() => Effect.sync(unregisterInCharge));

  const answer = (threadId: ThreadId, messageId: FreshAnswer["messageId"]) =>
    Effect.flatMap(DateTime.now, (now) =>
      store.modify((state) =>
        Effect.succeed({
          ...state,
          fresh: withAnswer(state.fresh ?? [], {
            threadId,
            quietUntil: DateTime.formatIso(DateTime.add(now, { milliseconds: QUIET_MS })),
            messageId,
          }),
        }),
      ),
    );

  const isBot = (threadId: ThreadId) =>
    Effect.map(
      sql`SELECT 1 FROM o8_bots WHERE thread_id = ${threadId} AND archived_at IS NULL LIMIT 1`,
      (rows) => rows.length > 0,
    );

  /** Null in a chat that has nothing to do with it, which is almost every one. */
  const freshStartOf = Effect.fn("O8Brief.freshStartOf")(function* (
    state: BriefState,
    threadId: ThreadId,
  ) {
    const working: O8FreshStart = "working";
    const failed: O8FreshStart = "failed";
    const offered: O8FreshStart = "offered";
    const moved: O8FreshStart = "moved";
    if (briefOf(state, threadId)?.carriedTo != null) {
      return (yield* inCharge(threadId)) === threadId ? null : moved;
    }
    const answered = state.fresh?.find((one) => one.threadId === threadId);
    if (answered?.messageId != null) {
      const [asked] = yield* sql<{
        readonly status: string;
        readonly started: number;
        readonly latest: number;
      }>`
        SELECT run.status AS "status",
          json_extract(run.payload_json, '$.startedAt') IS NOT NULL AS "started",
          NOT EXISTS (
          SELECT 1 FROM orchestration_v2_projection_runs AS later
          WHERE later.thread_id = run.thread_id AND later.ordinal > run.ordinal
            AND later.status <> 'queued'
        ) AS "latest"
        FROM orchestration_v2_projection_messages AS message
        JOIN orchestration_v2_projection_runs AS run ON run.run_id = message.run_id
        WHERE message.message_id = ${answered.messageId}
      `;
      if (asked !== undefined && !FINISHED.has(asked.status)) return working;
      // Taken out of the line again is a not now, and whoever went on here has moved on from it.
      if (asked?.started === 1 && asked.latest === 1) return failed;
    }
    const now = yield* DateTime.now;
    if (answered !== undefined && answered.quietUntil > DateTime.formatIso(now)) return null;
    const summaries = yield* sql<Summary>`
      SELECT json_extract(payload_json, '$.completedAt') AS "at",
        json_extract(payload_json, '$.afterTokenCount') AS "after"
      FROM orchestration_v2_projection_turn_items
      WHERE thread_id = ${threadId} AND type = 'compaction' AND status = 'completed'
        AND json_extract(payload_json, '$.completedAt') IS NOT NULL
      ORDER BY ordinal DESC LIMIT ${SUMMARIES_READ}
    `;
    if (!isFull(summaries, DateTime.toEpochMillis(now))) return null;
    const shell = yield* threads.getThreadShell(threadId);
    if (shell === null || shell.archivedAt !== null || isDelegatedAppThread(shell)) return null;
    // A bot is one chat for good, and keeps what it knows outside of it.
    return (yield* isBot(threadId)) ? null : offered;
  });

  const viewNow = Effect.fn("O8Brief.viewNow")(function* (threadId: ThreadId) {
    const state = yield* store.get;
    const fresh = yield* freshStartOf(state, threadId).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("oper8 could not tell whether a chat is full", { cause }).pipe(
          Effect.as(null),
        ),
      ),
    );
    return view(briefOf(state, threadId), fresh);
  });

  /** A summary can fill a chat up, and a run that ends can be the one that was to hand it over. */
  const chatMoved = (threadId: ThreadId) =>
    engine.streamDomainEvents.pipe(
      Stream.filter(
        (event) =>
          event.threadId === threadId &&
          ((event.type === "turn-item.updated" && event.payload.type === "compaction") ||
            event.type === "run.updated"),
      ),
      Stream.debounce("500 millis"),
      Stream.catchCause(() => Stream.empty),
    );

  const fresh: BriefService["Service"]["fresh"] = Effect.fn("O8Brief.fresh")(function* ({
    threadId,
  }) {
    const shell = yield* chatOf(threadId);
    const state = yield* store.get;
    if (briefOf(state, threadId)?.carriedTo != null) {
      return yield* refuse("This work already went on in a newer chat.");
    }
    if ((yield* freshStartOf(state, threadId)) === "working") return {};
    const key = `o8-brief:${yield* randomUuidV4}`;
    const messageId = MessageId.make(`message:${key}`);
    const { run } = yield* threads.sendToThread({
      projectId: shell.projectId,
      threadId,
      commandId: CommandId.make(`command:${key}`),
      messageId,
      text: FRESH_MESSAGE,
      attachments: [],
      // The job it is on gets finished here, by the agent that knows it.
      mode: "queue",
      createdBy: "user",
      creationSource: "web",
    });
    yield* answer(threadId, messageId);
    if (run.status !== "queued") return {};
    // What waits behind it moves along, so it goes first.
    const { runs, messages } = yield* threads.getThreadRecords(threadId, ["runs", "messages"], {
      runStatuses: ["queued"],
      messageRoles: ["user"],
    });
    const first = messageWaitingInLine({ runs, messages });
    if (first !== undefined && first.id !== run.id) {
      yield* threads
        .dispatch({
          type: "queued-run.reorder",
          commandId: CommandId.make(`command:${key}:first`),
          threadId,
          runId: run.id,
          beforeRunId: first.id,
        })
        .pipe(Effect.ignoreCause({ log: true }));
    }
    return {};
  }, Effect.mapError(asRefusal));

  const tell = Effect.fn("O8Brief.tell")(function* (threadId: ThreadId, runId: RunId) {
    const brief = briefOf(yield* store.get, threadId);
    if (brief === null) return undefined;
    const text = untoldText(brief, runId);
    if (text === null) return undefined;
    if (brief.untold?.runId === null) {
      yield* change(threadId, (now) =>
        Effect.map(existing(now), (one) =>
          one.untold === null ? one : { ...one, untold: { ...one.untold, runId } },
        ),
      );
    }
    return text;
  });
  const unregister = registerO8TurnContextResolver("o8.brief", ({ threadId, runId, userText }) =>
    tell(threadId, runId).pipe(
      Effect.map((text) =>
        userText.trim() === FRESH_MESSAGE
          ? [text, FRESH_INSTRUCTIONS].filter((part) => part !== undefined).join("\n\n")
          : text,
      ),
      Effect.catchCause((cause) =>
        Effect.logWarning("oper8 brief could not be told", { cause }).pipe(Effect.as(undefined)),
      ),
    ),
  );
  yield* Effect.addFinalizer(() => Effect.sync(unregister));

  return BriefService.of({
    subscribe: ({ threadId }) =>
      Stream.merge(
        store.changes.pipe(
          Stream.map((state) => ({
            brief: briefOf(state, threadId),
            fresh: state.fresh?.find((one) => one.threadId === threadId),
          })),
          Stream.changes,
        ),
        chatMoved(threadId),
      ).pipe(
        Stream.mapEffect(() => viewNow(threadId)),
        Stream.changes,
      ),
    nextSteps: store.changes.pipe(Stream.map(nextStepsOf), Stream.changes),
    read: Effect.fn("O8Brief.read")(function* (threadId) {
      return view(briefOf(yield* store.get, threadId));
    }),
    write,
    strike,
    request,
    carryOn,
    fresh,
    notNow: Effect.fn("O8Brief.notNow")(function* ({ threadId }) {
      yield* answer(threadId, null);
      return {};
    }, Effect.mapError(asRefusal)),
  });
});

export const layer = Layer.effect(BriefService, make);
