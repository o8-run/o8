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

import * as ServerConfig from "../config.ts";
import { registerO8TurnContextResolver } from "../o8/extensionApi.ts";
import { makeJsonStore } from "../o8/jsonStore.ts";
import { describe } from "../o8ReviewLoop/reviewLoopRules.ts";
import * as ThreadLaunch from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import {
  briefOf,
  BRIEFS_FILE,
  BriefState,
  carriedPage,
  CARRY_ON_MESSAGE,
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
    }) => Effect.Effect<{ readonly threadId: ThreadId }, O8BriefError>;
  }
>()("oper8/o8Brief/BriefService") {}

const refuse = (message: string) => new O8BriefError({ message });
const isRefusal = Schema.is(O8BriefError);
const asRefusal = (cause: unknown) => (isRefusal(cause) ? cause : refuse(describe(cause)));

const view = (brief: SavedBrief | null): O8BriefView => ({
  brief: brief === null ? null : toClient(brief),
});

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
    yield* chatOf(threadId);
    const at = yield* nowIso;
    return view(
      yield* change(threadId, (before) =>
        Effect.succeed(writePage({ before, threadId, page, at })),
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

  const carryOn: BriefService["Service"]["carryOn"] = Effect.fn("O8Brief.carryOn")(function* ({
    threadId,
    byOwnAgent,
  }) {
    const shell = yield* chatOf(threadId);
    // Two agents in one folder would write over each other.
    if (!byOwnAgent && shell.activeRunId !== null) {
      return yield* refuse("The agent is still working. Let it finish, or stop it first.");
    }
    if (!byOwnAgent && (shell.pendingBackgroundTasks ?? []).length > 0) {
      return yield* refuse("This chat still runs work in the background. Let it finish first.");
    }
    const brief = yield* existing(briefOf(yield* store.get, threadId));
    const key = `o8-brief:${yield* randomUuidV4}`;
    const fresh = ThreadId.make(`thread:${key}`);
    // Saved before the launch, whose first message already carries it.
    yield* change(fresh, () => Effect.succeed(carriedPage(brief, fresh)));
    yield* launchFrom(shell, fresh, key, byOwnAgent).pipe(
      Effect.tapError(() =>
        store
          .modify((state) => Effect.succeed(withoutBrief(state, fresh)))
          .pipe(Effect.ignore({ log: true })),
      ),
    );
    yield* change(threadId, (before) =>
      Effect.map(existing(before), (now) => ({ ...now, carriedTo: fresh })),
    );
    // The work has moved on, so the old chat leaves the list of open ones. It stays readable.
    yield* threads
      .closeThread({
        action: "settle",
        threadId,
        commandId: CommandId.make(`command:${key}:settle`),
        byOwnAgent,
      })
      .pipe(Effect.ignoreCause({ log: true }));
    return { threadId: fresh };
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
  const unregister = registerO8TurnContextResolver("o8.brief", ({ threadId, runId }) =>
    tell(threadId, runId).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("oper8 brief could not be told", { cause }).pipe(Effect.as(undefined)),
      ),
    ),
  );
  yield* Effect.addFinalizer(() => Effect.sync(unregister));

  return BriefService.of({
    subscribe: ({ threadId }) =>
      store.changes.pipe(
        Stream.map((state) => briefOf(state, threadId)),
        Stream.changes,
        Stream.map(view),
      ),
    nextSteps: store.changes.pipe(Stream.map(nextStepsOf), Stream.changes),
    read: Effect.fn("O8Brief.read")(function* (threadId) {
      return view(briefOf(yield* store.get, threadId));
    }),
    write,
    strike,
    request,
    carryOn,
  });
});

export const layer = Layer.effect(BriefService, make);
