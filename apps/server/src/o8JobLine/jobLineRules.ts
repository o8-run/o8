/** What the line decides, apart from how it reads and starts things. */
import {
  isO8JobEnded,
  type O8Job,
  type O8JobDoing,
  type O8JobLine,
  type O8JobPullRequest,
  type O8JobStopReason,
} from "@oper8/contracts/o8JobLine";
import type { OrchestrationV2ThreadShell } from "@oper8/contracts/orchestrationV2";
import type { PullRequestState } from "@oper8/contracts/pullRequest";
import {
  backgroundWorkHoldsCompletion,
  backgroundWorkNeedsUserAction,
} from "@oper8/shared/orchestrationV2PendingBackgroundWork";
import * as DateTime from "effect/DateTime";

/** A chat that just ended may still be waiting for its pull request to be linked. */
export const SETTLE_MS = 60_000;
/** Ended jobs stay on the line as its recent history. */
const ENDED_KEPT = 5;

export type JobThread = Pick<
  OrchestrationV2ThreadShell,
  | "status"
  | "activeRunId"
  | "pendingRuntimeRequest"
  | "pendingBackgroundTasks"
  | "runningSubagentCount"
  | "limitRecovery"
  | "lastError"
  | "latestRunCompletedAt"
  | "latestRunRequestedAt"
  | "deletedAt"
>;

/** A pull request of the job's chat, as its host has it now. */
export interface JobPull {
  readonly pullRequest: O8JobPullRequest;
  /** From the chat's own branch, rather than one it only mentions. */
  readonly own: boolean;
  readonly endedAt: string | null;
  readonly baseBranch: string;
  readonly mergeCommitSha: string | null;
}

export type JobVerdict =
  | { readonly type: "going"; readonly doing: O8JobDoing; readonly pull: JobPull | null }
  | { readonly type: "merged"; readonly pull: JobPull }
  | {
      readonly type: "stopped";
      readonly reason: O8JobStopReason;
      readonly detail: string | null;
      readonly pull: JobPull | null;
    };

const LIVE_STATUSES: ReadonlySet<JobThread["status"]> = new Set([
  "queued",
  "preparing",
  "starting",
  "running",
  "waiting",
]);

const isTurnRunning = (thread: JobThread): boolean =>
  thread.activeRunId !== null || LIVE_STATUSES.has(thread.status);

const isAsking = (thread: JobThread): boolean =>
  (thread.pendingRuntimeRequest !== null && thread.pendingRuntimeRequest.blocking !== false) ||
  backgroundWorkNeedsUserAction(thread.pendingBackgroundTasks ?? []);

const isBusy = (thread: JobThread): boolean =>
  isTurnRunning(thread) ||
  (thread.runningSubagentCount ?? 0) > 0 ||
  backgroundWorkHoldsCompletion(thread.pendingBackgroundTasks ?? []);

const newest = (pulls: ReadonlyArray<JobPull>, state: PullRequestState) =>
  pulls
    .filter((pull) => pull.pullRequest.state === state)
    .toSorted((left, right) => (right.endedAt ?? "").localeCompare(left.endedAt ?? ""))[0] ?? null;

/**
 * Where a started job stands. `thread` is null when its chat is gone or it never had one, and
 * `pulls` is null when the host could not be read, which decides nothing.
 */
export function judgeJob(input: {
  readonly job: Pick<O8Job, "threadId" | "startedAt">;
  readonly thread: JobThread | null;
  readonly pulls: ReadonlyArray<JobPull> | null;
  readonly now: number;
}): JobVerdict {
  const { job, now } = input;
  const thread = input.thread?.deletedAt === null ? input.thread : null;
  const asking = thread !== null && isAsking(thread);
  if (input.pulls === null) {
    return { type: "going", doing: asking ? "asking" : "unreadable", pull: null };
  }
  // What ended before the job began is someone else's work that its chat only mentions.
  const since = job.startedAt === null ? 0 : Date.parse(job.startedAt);
  const during = input.pulls.filter(
    (pull) => pull.endedAt === null || Date.parse(pull.endedAt) >= since,
  );
  const own = during.filter((pull) => pull.own);
  const pulls = own.length > 0 ? own : during;
  const open = newest(pulls, "open");
  const merged = newest(pulls, "merged");
  const closed = newest(pulls, "closed");

  const going = (doing: O8JobDoing): JobVerdict => ({
    type: "going",
    doing: asking ? "asking" : doing,
    pull: open ?? merged ?? closed,
  });
  if (open !== null) {
    return going(thread !== null && isBusy(thread) ? "working" : "pull-request-open");
  }
  if (merged !== null) {
    // Its turn may still open a second pull request.
    return thread !== null && isTurnRunning(thread) && !asking
      ? going("working")
      : { type: "merged", pull: merged };
  }
  if (thread !== null && (asking || isBusy(thread))) return going("working");
  if (thread?.limitRecovery?.autoResume === true) return going("usage-limit");

  const stopped = (reason: O8JobStopReason, detail: string | null = null): JobVerdict => ({
    type: "stopped",
    reason,
    detail,
    pull: closed,
  });
  if (closed !== null) return stopped("closed");
  if (thread === null) return stopped(job.threadId === null ? "no-pull-request" : "chat-gone");
  const quietSince = thread.latestRunCompletedAt ?? thread.latestRunRequestedAt ?? null;
  const quietMs = quietSince === null ? since : DateTime.toEpochMillis(quietSince);
  if (now - quietMs < SETTLE_MS) return going("working");
  switch (thread.status) {
    case "failed":
      return stopped("agent-failed", thread.lastError ?? null);
    case "interrupted":
    case "cancelled":
      return stopped("agent-stopped");
    default:
      return stopped("no-pull-request");
  }
}

export const jobIdsOf = (job: Pick<O8Job, "id" | "attempt">): string =>
  `o8-job-line:${job.id}:${job.attempt}`;

const titleLine = (task: string) => task.trim().split("\n", 1)[0]!.trim();

export const jobTitleOf = (task: string): string => {
  const line = titleLine(task).replace(/^#+\s*/, "");
  return line.length > 80 ? `${line.slice(0, 79).trimEnd()}…` : line || "Next job";
};

/** The next job waits for this one's merge, so its agent has to know that is how it ends. */
export const jobPrompt = (task: string, base: string): string =>
  `${task}

---
This is one job in a line. The next one starts by itself when your pull request merges. When the work is done, commit it, push a branch and open one pull request into \`${base}\`, and make sure it is linked to this chat. Opening it is part of the job and already approved. If there is nothing to change, say so instead.`;

export const updateLine = (
  lines: ReadonlyArray<O8JobLine>,
  line: O8JobLine,
): ReadonlyArray<O8JobLine> =>
  lines.some((candidate) => candidate.projectId === line.projectId)
    ? lines.map((candidate) => (candidate.projectId === line.projectId ? line : candidate))
    : [...lines, line];

export const updateJob = (line: O8JobLine, id: string, change: Partial<O8Job>): O8JobLine => ({
  ...line,
  jobs: line.jobs.map((job) => (job.id === id ? { ...job, ...change } : job)),
});

/** Drops the oldest ended jobs. */
export const trimEnded = (line: O8JobLine): O8JobLine => {
  const drop = line.jobs.filter(isO8JobEnded).length - ENDED_KEPT;
  if (drop <= 0) return line;
  const dropped = new Set(
    line.jobs
      .filter(isO8JobEnded)
      .slice(0, drop)
      .map((job) => job.id),
  );
  return { ...line, jobs: line.jobs.filter((job) => !dropped.has(job.id)) };
};

/** Moves a waiting job in front of `before`, or to the end. It never passes a started job. */
export const moveJob = (line: O8JobLine, id: string, before: string | null): O8JobLine => {
  const moving = line.jobs.find((job) => job.id === id);
  if (moving === undefined || before === id) return line;
  const rest = line.jobs.filter((job) => job.id !== id);
  const at = before === null ? -1 : rest.findIndex((job) => job.id === before);
  return {
    ...line,
    jobs: at === -1 ? [...rest, moving] : [...rest.slice(0, at), moving, ...rest.slice(at)],
  };
};
