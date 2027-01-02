import type { EnvironmentId, ThreadId } from "@oper8/contracts/baseSchemas";
import type { ScopedThreadRef } from "@oper8/contracts/environment";
import type { O8Bot, O8BotId, O8BotMemory, O8BotRun, O8BotState } from "@oper8/contracts/o8Bots";
import type { ScheduledTask, ScheduledTaskListResult } from "@oper8/contracts/scheduledTask";
import * as DateTime from "effect/DateTime";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import { scopedThreadKey } from "../environment/scoped.ts";
import { describeO8Review } from "../o8Reviews.ts";
import { minuteAtom } from "./minuteAtom.ts";
import type { EnvironmentThreadShell } from "./models.ts";
import type { O8Need } from "./o8NeedsYou.ts";
import { unseenEndAt } from "./o8StartPage.ts";
import { isThreadWorking } from "./threadInbox.ts";

export interface O8BotSaid {
  readonly run: O8BotRun;
  readonly text: string;
}

/** Everything a bot's page shows, in the order the person needs it. */
export interface O8BotPage {
  readonly bot: O8Bot;
  /** What goes no further until the person answers, in any of the bot's chats. */
  readonly needs: ReadonlyArray<O8Need>;
  /** Runs that ended without a result and that nobody has answered since. */
  readonly stuck: ReadonlyArray<O8BotRun>;
  readonly working: ReadonlyArray<O8BotRun>;
  /** Busy in its own chat with something that is no run, such as talking with the person. */
  readonly talking: boolean;
  readonly report: O8BotSaid | null;
  /** What it answered somebody after that report, until its chat goes on. */
  readonly answer: O8BotSaid | null;
  /** What else ended in the last seven days, the newest first. */
  readonly earlier: ReadonlyArray<O8BotRun>;
  readonly schedule: ReadonlyArray<ScheduledTask>;
  /** What the person told it first, then what it noticed itself. */
  readonly memories: ReadonlyArray<O8BotMemory>;
  /** What the page tells that its chats still count as not seen, and since when. */
  readonly unseen: ReadonlyArray<{ readonly threadId: ThreadId; readonly at: string }>;
}

type Shell = Pick<EnvironmentThreadShell, "latestUserMessageAt" | "latestUserAuthoredMessageAt"> &
  Parameters<typeof isThreadWorking>[0] &
  Parameters<typeof unseenEndAt>[0];

const spokeAt = (shell: Shell | null) =>
  shell === null ? null : (shell.latestUserAuthoredMessageAt ?? shell.latestUserMessageAt);

const isAnswer = ({ run }: O8BotSaid) =>
  run.startedBy === "person" || run.startedBy === "chat" || run.startedBy === "call";

const chatOf = (need: O8Need): ThreadId | null =>
  "thread" in need
    ? need.thread.threadId
    : need.kind === "review"
      ? describeO8Review(need.loop).chat
      : null;

export function o8BotPage(input: {
  readonly state: O8BotState;
  readonly environmentId: EnvironmentId;
  readonly botId: O8BotId;
  readonly needs: ReadonlyArray<O8Need>;
  readonly tasks: ReadonlyArray<ScheduledTask>;
  readonly shellOf: (threadId: ThreadId) => Shell | null;
  readonly now: string;
}): O8BotPage | null {
  const { state, environmentId, botId, shellOf } = input;
  const bot = state.bots.find(({ id }) => id === botId);
  if (bot === undefined) return null;

  const runs = state.runs
    .filter((run) => run.botId === botId)
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  const chats = new Set<ThreadId>([bot.threadId, ...runs.map(({ runThreadId }) => runThreadId)]);

  const since = DateTime.formatIso(DateTime.subtract(DateTime.makeUnsafe(input.now), { days: 7 }));
  const ended = runs.filter(({ status, updatedAt }) => status !== "running" && updatedAt >= since);
  const replied = (run: O8BotRun) =>
    // A newer run in the same chat replaces it, and a word from the person means they saw it.
    runs.some(
      (other) => other.runThreadId === run.runThreadId && other.createdAt > run.createdAt,
    ) || [bot.threadId, run.runThreadId].some((id) => (spokeAt(shellOf(id)) ?? "") > run.updatedAt);
  const stuck = ended.filter(
    (run) => run.status !== "completed" && run.stopped !== true && !replied(run),
  );

  const working = runs.filter(({ status }) => status === "running");
  const chat = shellOf(bot.threadId);
  const said = (state.reports ?? []).flatMap(({ runId, text }): O8BotSaid[] => {
    const run = runs.find(({ id }) => id === runId);
    return run === undefined ? [] : [{ run, text }];
  });
  const answered = said.find(isAnswer) ?? null;
  // A bot that only ever answered has nothing else to show.
  const report = said.find((one) => !isAnswer(one)) ?? answered;
  const last = chat?.latestRun;
  const wentOn = (run: O8BotRun) =>
    last != null && last.completedAt !== null && (last.requestedAt ?? "") > run.createdAt;
  const answer =
    answered !== null &&
    report !== null &&
    answered.run.updatedAt > report.run.updatedAt &&
    !wentOn(answered.run)
      ? answered
      : null;

  const told = ended.reduce((last, { updatedAt }) => (updatedAt > last ? updatedAt : last), "");
  // What it answered the person after its last run is only in its chat.
  const shown = [...chats].filter((id) =>
    id === bot.threadId
      ? (spokeAt(chat) ?? "") <= told
      : ended.some(({ runThreadId }) => runThreadId === id),
  );

  return {
    bot,
    needs: input.needs.filter((need) => {
      const chatId = chatOf(need);
      return need.environmentId === environmentId && chatId !== null && chats.has(chatId);
    }),
    stuck,
    working,
    talking:
      chat !== null &&
      isThreadWorking(chat) &&
      !working.some(({ runThreadId }) => runThreadId === bot.threadId),
    report,
    answer,
    earlier: ended.filter(
      (run) => run !== report?.run && run !== answer?.run && !stuck.includes(run),
    ),
    schedule: input.tasks.filter(({ threadId }) => threadId === bot.threadId),
    memories: state.memories
      .filter((memory) => memory.botId === botId)
      .sort((left, right) =>
        left.owner === right.owner
          ? right.updatedAt.localeCompare(left.updatedAt)
          : left.owner === "user"
            ? -1
            : 1,
      ),
    unseen: shown.flatMap((threadId) => {
      const shell = shellOf(threadId);
      const at = shell && unseenEndAt(shell);
      return at ? [{ threadId, at }] : [];
    }),
  };
}

/** The chats that are read on a bot's page, so a list of chats leaves them out. */
export function o8BotChatIds(state: O8BotState | null | undefined): ReadonlySet<ThreadId> {
  const bots = (state?.bots ?? []).filter((bot) => bot.archivedAt === null);
  const ids = new Set(bots.map((bot) => bot.id));
  const runs = (state?.runs ?? []).filter((run) => ids.has(run.botId));
  return new Set([...bots.map((bot) => bot.threadId), ...runs.map((run) => run.runThreadId)]);
}

/** The bots in use on every known computer, and the chats that are read on their pages. */
export interface O8BotList {
  readonly bots: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly bot: O8Bot;
    readonly running: boolean;
  }>;
  /** By `scopedThreadKey`. */
  readonly chats: ReadonlySet<string>;
}

export function createO8BotListAtom(input: {
  readonly botsAtom: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<AsyncResult.AsyncResult<O8BotState, unknown>>;
  readonly environmentIdsAtom: Atom.Atom<ReadonlyArray<EnvironmentId>>;
}) {
  return Atom.make((get): O8BotList => {
    const bots: Array<O8BotList["bots"][number]> = [];
    const chats = new Set<string>();
    for (const environmentId of get(input.environmentIdsAtom)) {
      const state = AsyncResult.getOrElse(get(input.botsAtom(environmentId)), () => null);
      for (const bot of state?.bots ?? []) {
        if (bot.archivedAt !== null) continue;
        const running = state!.runs.some((run) => run.botId === bot.id && run.status === "running");
        bots.push({ environmentId, bot, running });
      }
      for (const threadId of o8BotChatIds(state)) {
        chats.add(scopedThreadKey({ environmentId, threadId }));
      }
    }
    return { bots, chats };
  });
}

/** One bot's page, live. Undefined until its computer answered, null when it has no such bot. */
export function createO8BotPageAtoms(input: {
  readonly botsAtom: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<AsyncResult.AsyncResult<O8BotState, unknown>>;
  readonly tasksAtom: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<AsyncResult.AsyncResult<ScheduledTaskListResult, unknown>>;
  readonly needsAtom: Atom.Atom<ReadonlyArray<O8Need>>;
  readonly threadShellAtom: (ref: ScopedThreadRef) => Atom.Atom<EnvironmentThreadShell | null>;
}) {
  return Atom.family((environmentId: EnvironmentId) =>
    Atom.family((botId: O8BotId) =>
      Atom.make((get): O8BotPage | null | undefined => {
        const state = AsyncResult.getOrElse(get(input.botsAtom(environmentId)), () => null);
        if (state === null) return undefined;
        const tasks = AsyncResult.getOrElse(get(input.tasksAtom(environmentId)), () => null);
        return o8BotPage({
          state,
          environmentId,
          botId,
          needs: get(input.needsAtom),
          tasks: tasks?.tasks ?? [],
          shellOf: (threadId) => get(input.threadShellAtom({ environmentId, threadId })),
          now: get(minuteAtom),
        });
      }),
    ),
  );
}
