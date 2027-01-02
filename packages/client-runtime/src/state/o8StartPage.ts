import type { EnvironmentId, ProjectId, RunId } from "@oper8/contracts/baseSchemas";
import type { ScopedThreadRef } from "@oper8/contracts/environment";
import type { O8BotState } from "@oper8/contracts/o8Bots";
import { O8_START_PAGE_WS_METHODS, type O8NextSteps } from "@oper8/contracts/o8StartPage";
import * as DateTime from "effect/DateTime";
import * as Equal from "effect/Equal";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import type { EnvironmentServerConfig } from "../connection/presentation.ts";
import type { EnvironmentRegistry } from "../connection/registry.ts";
import { threadKey } from "./entities.ts";
import { minuteAtom } from "./minuteAtom.ts";
import type { EnvironmentThreadShell } from "./models.ts";
import type { O8Need } from "./o8NeedsYou.ts";
import {
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";
import { effectiveSnoozed, hasUnseenRunFailure } from "./threadSettled.ts";
import { hasUnseenCompletion, resolveThreadListStatus } from "./threadStatus.ts";

const DAY_MS = 24 * 60 * 60 * 1000;
/** A brief nobody touched for this long is no longer where the owner left off. */
const STEP_DAYS = 14;
const WORKED_SHOWN = 3;

interface InChat {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly thread: ScopedThreadRef;
  readonly key: string;
  /** The chat's own title. */
  readonly title: string;
}

/** A chat that ended its work after the owner last looked at it. */
export interface O8Finished extends InChat {
  readonly at: string;
  /** It ended in an error instead of a result. */
  readonly failed: boolean;
  /** The run whose reply says what came of it; null after a check that had nothing to say. */
  readonly runId: RunId | null;
}

export interface O8Working extends InChat {
  readonly since: string | null;
}

/** What a resting chat's brief says comes next. */
export interface O8ToPickUp extends InChat {
  readonly step: string;
  readonly at: string;
}

export interface O8StartPage {
  /** Newest first. */
  readonly finished: ReadonlyArray<O8Finished>;
  /** The longest at work first. */
  readonly working: ReadonlyArray<O8Working>;
  readonly toPickUp: ReadonlyArray<O8ToPickUp>;
  /** The titles of the chats the owner wrote in since yesterday, the latest first. */
  readonly since: ReadonlyArray<string>;
}

export function createO8StartPageAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    nextSteps: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:o8-start-page:next-steps",
      tag: O8_START_PAGE_WS_METHODS.nextSteps,
    }),
    result: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:o8-start-page:result",
      tag: O8_START_PAGE_WS_METHODS.result,
    }),
  };
}

/** An older computer lists its chats but cannot say more about them. */
export const answersO8StartPage = (config: EnvironmentServerConfig | undefined) =>
  config?.environment.capabilities.o8StartPage === true;

const startOfYesterday = (now: number) => {
  // oxlint-disable-next-line effecttsgo/global-date -- the device's local calendar, outside any Effect
  const day = new Date(now);
  day.setHours(0, 0, 0, 0);
  day.setDate(day.getDate() - 1);
  return day.getTime();
};

/** When a chat ended with something the owner has not looked at. */
export const unseenEndAt = (
  shell: Parameters<typeof hasUnseenCompletion>[0] & Parameters<typeof hasUnseenRunFailure>[0],
): string | null => {
  const failed = hasUnseenRunFailure(shell);
  if (!failed && !hasUnseenCompletion(shell)) return null;
  const { latestRunQuiet, lastResultAt } = shell.source ?? {};
  if (!failed && latestRunQuiet === true)
    return lastResultAt ? DateTime.formatIso(lastResultAt) : null;
  return shell.latestRun?.completedAt ?? shell.latestRun?.startedAt ?? null;
};

/** Since when a chat that works has been at it. */
export const workingSince = (
  shell: Pick<EnvironmentThreadShell, "runtime" | "latestRun">,
): string | null =>
  shell.runtime?.activityStartedAt ??
  shell.latestRun?.startedAt ??
  shell.latestRun?.requestedAt ??
  null;

const finishedOf = (shell: EnvironmentThreadShell, chat: InChat): O8Finished | null => {
  const at = unseenEndAt(shell);
  if (at === null) return null;
  const failed = hasUnseenRunFailure(shell);
  const quiet = !failed && shell.source.latestRunQuiet === true;
  return { ...chat, at, failed, runId: quiet ? null : (shell.latestRun?.runId ?? null) };
};

/** What happened while the owner was away and what is left, over every connected computer. */
export function createO8StartPageAtom(input: {
  /** The chats of the chat list, without those that belong under another chat. */
  readonly threadShellsAtom: Atom.Atom<ReadonlyArray<EnvironmentThreadShell>>;
  readonly needsAtom: Atom.Atom<ReadonlyArray<O8Need>>;
  readonly connectedEnvironmentIdsAtom: Atom.Atom<ReadonlyArray<EnvironmentId>>;
  readonly serverConfigsAtom: Atom.Atom<ReadonlyMap<EnvironmentId, EnvironmentServerConfig>>;
  readonly nextStepsAtom: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<AsyncResult.AsyncResult<O8NextSteps, unknown>>;
  readonly botsAtom: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<AsyncResult.AsyncResult<O8BotState, unknown>>;
}) {
  return Atom.make((get): O8StartPage => {
    const minute = get(minuteAtom);
    const now = Date.parse(minute);
    const asking = new Set(
      get(input.needsAtom).flatMap((need) => ("thread" in need ? threadKey(need.thread) : [])),
    );
    const yesterday = startOfYesterday(now);

    const finished: Array<O8Finished> = [];
    const working: Array<O8Working> = [];
    const worked: Array<{ readonly title: string; readonly at: number }> = [];
    const resting = new Map<string, InChat>();
    const endedAt = new Map<string, string>();
    for (const shell of get(input.threadShellsAtom)) {
      if (shell.archivedAt !== null) continue;
      const { environmentId, projectId, title } = shell;
      const thread = { environmentId, threadId: shell.id };
      const key = threadKey(thread);
      endedAt.set(key, shell.latestRun?.completedAt ?? "");
      const wroteAt = Date.parse(
        (shell.latestUserAuthoredMessageAt === undefined
          ? shell.latestUserMessageAt
          : shell.latestUserAuthoredMessageAt) ?? "",
      );
      if (wroteAt >= yesterday && title.trim() !== "") worked.push({ title, at: wroteAt });
      if (effectiveSnoozed(shell, { now: minute }) || asking.has(key)) continue;

      const chat = { environmentId, projectId, thread, key, title };
      const status = resolveThreadListStatus(shell);
      if (status === "working" || status === "preparing" || status === "waiting") {
        working.push({ ...chat, since: workingSince(shell) });
        continue;
      }
      // Settled by hand or by its agent: that work is put away.
      if (shell.settledOverride === "settled") continue;
      if (status !== "ready" && status !== "failed" && status !== "limited") continue;
      const done = finishedOf(shell, chat);
      if (done !== null) finished.push(done);
      else resting.set(key, chat);
    }

    const servers = get(input.serverConfigsAtom);
    const toPickUp = get(input.connectedEnvironmentIdsAtom).flatMap((environmentId) => {
      if (!answersO8StartPage(servers.get(environmentId))) return [];
      const steps =
        AsyncResult.getOrElse(get(input.nextStepsAtom(environmentId)), () => null)?.steps ?? [];
      return steps.flatMap(({ threadId, text, at }): ReadonlyArray<O8ToPickUp> => {
        const chat = resting.get(threadKey({ environmentId, threadId }));
        return chat === undefined || now - Date.parse(at) > STEP_DAYS * DAY_MS
          ? []
          : [{ ...chat, step: text, at }];
      });
    });

    // A bot tells what came of a job in its own chat, so the job's chat has no news of its own.
    const retold = new Set<string>();
    for (const environmentId of get(input.connectedEnvironmentIdsAtom)) {
      const state = AsyncResult.getOrElse(get(input.botsAtom(environmentId)), () => null);
      const chatOf = new Map(state?.bots.map(({ id, threadId }) => [id, threadId]));
      for (const { botId, runThreadId } of state?.runs ?? []) {
        const threadId = chatOf.get(botId);
        if (threadId === undefined || threadId === runThreadId) continue;
        const job = threadKey({ environmentId, threadId: runThreadId });
        const told = endedAt.get(threadKey({ environmentId, threadId }));
        if (told && told >= (endedAt.get(job) ?? "")) retold.add(job);
      }
    }

    return {
      finished: finished
        .filter(({ key }) => !retold.has(key))
        .sort((left, right) => right.at.localeCompare(left.at)),
      working: working.sort((left, right) => (left.since ?? "").localeCompare(right.since ?? "")),
      toPickUp: toPickUp.sort((left, right) => right.at.localeCompare(left.at)),
      since: [
        ...new Set(worked.sort((left, right) => right.at - left.at).map(({ title }) => title)),
      ].slice(0, WORKED_SHOWN),
    };
  }).pipe(Atom.withEquality(Equal.equals), Atom.withLabel("o8-start-page"));
}
