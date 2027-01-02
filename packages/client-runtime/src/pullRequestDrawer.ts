import {
  o8ReviewRepairNow,
  o8ReviewTestRuns,
  type O8ReviewLoop,
} from "@oper8/contracts/o8ReviewLoop";
import type { PullRequestCheck, PullRequestDetail } from "@oper8/contracts/pullRequest";

import { type O8MergeStage, o8MergeStageOf } from "./state/o8MergeQueue.ts";

/** Rows that stand for work: a placeholder is not a check, and a skipped one has nothing to wait for. */
export function countedPullRequestChecks(
  checks: ReadonlyArray<PullRequestCheck>,
): ReadonlyArray<PullRequestCheck> {
  return checks.filter((check) => check.placeholder !== true && check.status !== "skipped");
}

const isFailed = (check: PullRequestCheck) =>
  check.status === "failure" || check.status === "cancelled";
const isWaiting = (check: PullRequestCheck) =>
  check.status === "pending" || check.status === "action-required";

export type PullRequestDrawerState =
  | { readonly kind: "merged"; readonly onItsOwn: boolean }
  | { readonly kind: "merging"; readonly stage: O8MergeStage; readonly position: number | null }
  | { readonly kind: "stopped" }
  | { readonly kind: "repairing-checks"; readonly checks: ReadonlyArray<string> }
  | { readonly kind: "resolving-conflicts" }
  | { readonly kind: "reviewing" }
  | { readonly kind: "author-fixing" }
  /** Newer commits wait for a review. */
  | { readonly kind: "changed-since" }
  /** The project's own test of a passed change runs. */
  | { readonly kind: "testing" }
  | { readonly kind: "conflicts" }
  | { readonly kind: "check-failed"; readonly checks: ReadonlyArray<PullRequestCheck> }
  | { readonly kind: "checks"; readonly done: number; readonly total: number }
  | { readonly kind: "changes-needed" }
  | { readonly kind: "rounds-ran-out" }
  | { readonly kind: "author-pushed-nothing" }
  | { readonly kind: "waits-for-checks" }
  | { readonly kind: "draft" }
  | { readonly kind: "checks-passed" }
  /** The reviewer passed it, but something keeps it from merging by itself. */
  | { readonly kind: "waits-for-you"; readonly reason: string }
  | { readonly kind: "ready" }
  | { readonly kind: "open" };

type DrawerDetail = Pick<
  PullRequestDetail,
  "state" | "isDraft" | "mergeability" | "checks" | "reviewDecision" | "headSha" | "mergeQueue"
>;

function checksState(checks: ReadonlyArray<PullRequestCheck>): PullRequestDrawerState | null {
  const counted = countedPullRequestChecks(checks);
  const failed = counted.filter(isFailed);
  if (failed.length > 0) return { kind: "check-failed", checks: failed };
  const waiting = counted.filter(isWaiting).length;
  if (waiting === 0) return null;
  return { kind: "checks", done: counted.length - waiting, total: counted.length };
}

const hasPassedChecks = (detail: DrawerDetail) =>
  countedPullRequestChecks(detail.checks).some((check) => check.status === "success");

/**
 * The detail the drawer may speak from. A review loop learns of a push before the next detail read,
 * and until that read arrives its checks and conflicts describe a commit that is no longer the head.
 */
export function currentPullRequestDetail<T extends Pick<PullRequestDetail, "headSha" | "state">>(
  detail: T | null,
  loop: Pick<O8ReviewLoop, "headSha"> | null,
): T | null {
  if (detail === null || loop === null || detail.state === "merged") return detail;
  return loop.headSha === null || detail.headSha === undefined || detail.headSha === loop.headSha
    ? detail
    : null;
}

/** The one thing about a pull request that matters most right now. */
export function resolvePullRequestDrawerState(input: {
  readonly loop: O8ReviewLoop | null;
  readonly detail: DrawerDetail | null;
  readonly mergePending: boolean;
}): PullRequestDrawerState {
  const { loop, detail } = input;
  if (loop?.status === "merged" || detail?.state === "merged") {
    return { kind: "merged", onItsOwn: loop?.status === "merged" && loop.mergesItself === true };
  }
  // The host's queue may hold one that nobody merged from here.
  const mergeQueue = loop?.mergeQueue ?? detail?.mergeQueue;
  if (loop?.status === "merging" || mergeQueue !== undefined || input.mergePending) {
    return {
      kind: "merging",
      stage: o8MergeStageOf({
        status: "merging",
        waitsForHost: loop?.waitsForHost === true || mergeQueue !== undefined,
        mergeQueue,
      }),
      position: mergeQueue?.position ?? null,
    };
  }
  if (loop?.status === "failed") return { kind: "stopped" };
  if (loop !== null) {
    const repair = o8ReviewRepairNow(loop);
    if (repair !== null) {
      return repair.kind === "conflict"
        ? { kind: "resolving-conflicts" }
        : { kind: "repairing-checks", checks: repair.checks };
    }
    if (loop.status === "reviewing") return { kind: "reviewing" };
    if (loop.status === "fixing") return { kind: "author-fixing" };
    if (loop.newerSha !== undefined) return { kind: "changed-since" };
  }
  if (detail?.mergeability === "conflicting") return { kind: "conflicts" };
  if (loop !== null && o8ReviewTestRuns(loop)) return { kind: "testing" };
  const checks = detail === null ? null : checksState(detail.checks);
  if (checks !== null) return checks;
  if (loop?.status === "awaiting-approval") {
    if (loop.mergesItself === true) {
      return {
        kind: detail !== null && hasPassedChecks(detail) ? "checks-passed" : "waits-for-checks",
      };
    }
    if (loop.readyReason === "rounds-ran-out") {
      return { kind: loop.reviewOnly === true ? "changes-needed" : "rounds-ran-out" };
    }
    if (loop.readyReason === "author-pushed-nothing") return { kind: "author-pushed-nothing" };
    if (loop.error !== null) return { kind: "waits-for-you", reason: loop.error };
    return { kind: "ready" };
  }
  if (detail === null) return { kind: "open" };
  if (detail.isDraft) return { kind: "draft" };
  if (hasPassedChecks(detail)) return { kind: "checks-passed" };
  return detail.mergeability === "mergeable" &&
    detail.reviewDecision !== "changes-requested" &&
    detail.reviewDecision !== "review-required"
    ? { kind: "ready" }
    : { kind: "open" };
}

export interface PullRequestCheckSpan {
  /** Where the bar sits on the shared timeline, from 0 to 1. */
  readonly start: number;
  readonly end: number;
  readonly durationMs: number;
}

export interface PullRequestCheckTimeline {
  /** Null when the host gave no times at all. */
  readonly totalMs: number | null;
  readonly spanOf: (check: PullRequestCheck) => PullRequestCheckSpan | null;
}

/** Places every check on one timeline, running ones up to `now`. */
export function pullRequestCheckTimeline(
  checks: ReadonlyArray<PullRequestCheck>,
  now: number,
): PullRequestCheckTimeline {
  const timesOf = (check: PullRequestCheck) => {
    const start = Date.parse(check.startedAt ?? "");
    if (Number.isNaN(start) || check.status === "skipped") return null;
    const completed = Date.parse(check.completedAt ?? "");
    if (!Number.isNaN(completed)) return { start, end: Math.max(start, completed) };
    // A finished check whose end the host left out would otherwise look as if it still ran.
    return check.status === "pending" ? { start, end: Math.max(start, now) } : null;
  };
  const times = checks.flatMap((check) => timesOf(check) ?? []);
  if (times.length === 0) return { totalMs: null, spanOf: () => null };
  const first = Math.min(...times.map((time) => time.start));
  const last = Math.max(...times.map((time) => time.end));
  const total = Math.max(1, last - first);
  return {
    totalMs: last - first,
    spanOf: (check) => {
      const time = timesOf(check);
      return time === null
        ? null
        : {
            start: (time.start - first) / total,
            end: (time.end - first) / total,
            durationMs: time.end - time.start,
          };
    },
  };
}

export interface PullRequestCheckFailure {
  /** `path/to/test.ts:42`, when the log names one. */
  readonly where: string | null;
  readonly title: string | null;
  readonly expected: string | null;
  readonly received: string | null;
  /** What went wrong in the log's own words, when it does not say what it expected. */
  readonly lines: ReadonlyArray<string>;
}

const ANSI = /\u001B\[[0-9;?]*[ -/]*[@-~]/gu;
const LOG_PREFIX = /^(?:[^\t]*\t[^\t]*\t)?\uFEFF?\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z ?/u;
const TEST_FILE = /((?:[\w@.()[\]-]+\/)*[\w@.()[\]-]+\.(?:spec|test|cy)\.[cm]?[jt]sx?(?::\d+)?)/u;
const TEST_NAME_SEPARATOR = /\s+[›>]\s+/u;
const ERROR_LINE = /\berror\b|\bfail(?:ed|ure)?\b|_test\.go:\d+: |✘|✗|×/iu;
const MAX_LINES = 6;

const valueAfter = (lines: ReadonlyArray<string>, label: RegExp): string | null => {
  for (const line of lines) {
    const value = label.exec(line)?.[1]?.trim();
    if (value) return value;
  }
  return null;
};

/** Reads the first failure out of a test runner's log, or the error lines when it has none. */
export function parsePullRequestCheckFailure(log: string): PullRequestCheckFailure {
  const lines = log
    .replace(ANSI, "")
    .split(/\r?\n/u)
    .map((line) =>
      line
        .replace(LOG_PREFIX, "")
        .replace(/^##\[error\]/u, "")
        .trimEnd(),
    );
  // Playwright and Jest number or bullet a failed test; Vitest and Bun head it with FAIL.
  const at = lines.findIndex(
    (line) => TEST_NAME_SEPARATOR.test(line) && /^\s*(?:\d+\)|●|FAIL\b|✘|✗|×|\(fail\))/u.test(line),
  );
  if (at !== -1) {
    const heading = lines[at]!.replace(/^\s*(?:\d+\)|●|FAIL|✘|✗|×|\(fail\))\s*/u, "");
    const after = lines.slice(at + 1, at + 40);
    const file =
      TEST_FILE.exec(heading)?.[1] ??
      TEST_FILE.exec(after.find((line) => TEST_FILE.test(line)) ?? "")?.[1] ??
      null;
    // A stack frame's "(file:3:4)" opens a bracket that the path does not close.
    const where = file?.replace(/^\((?![^)]*\))/u, "") ?? null;
    const title = heading
      .split(TEST_NAME_SEPARATOR)
      .filter((part) => !TEST_FILE.test(part) && !/^\[[^\]]+\]$/u.test(part.trim()))
      .map((part) => part.replace(/(?:\s*\(\d[\d.]*m?s\))?[\s─]*$/u, "").trim())
      .filter((part) => part.length > 0)
      .join(" › ");
    const expected =
      valueAfter(after, /^\s*Expected(?: \w+)?:\s*(.+)$/u) ??
      valueAfter(after, /^\s*-\s+(?!Expected\b)(.+)$/u);
    const received =
      valueAfter(after, /^\s*Received(?: \w+)?:\s*(.+)$/u) ??
      valueAfter(after, /^\s*\+\s+(?!Received\b)(.+)$/u);
    const compared = expected !== null && received !== null;
    return {
      where,
      title: title || null,
      expected: compared ? expected : null,
      received: compared ? received : null,
      lines: compared
        ? []
        : after
            .filter((line) => /\b\w*Error\b:|^\s*Error:/u.test(line))
            .slice(0, 2)
            .map((line) => line.trim()),
    };
  }
  const written = lines.filter(
    (line) =>
      line.trim().length > 0 && !/^\s*(?:Process completed with exit code|FAIL$)/u.test(line),
  );
  const errors = written.filter((line) => ERROR_LINE.test(line));
  return {
    where: null,
    title: null,
    expected: null,
    received: null,
    lines: (errors.length > 0 ? errors.slice(0, MAX_LINES) : written.slice(-MAX_LINES)).map(
      (line) => line.trim(),
    ),
  };
}

/** Whether the branch's last commit is the base being merged into it, as `git merge` writes it. */
export function isBaseMergeCommit(headline: string, baseBranch: string): boolean {
  const match = /^Merge (?:remote-tracking )?branch '([^']+)'/u.exec(headline);
  if (match === null) return false;
  const merged = match[1]!;
  return merged === baseBranch || merged.endsWith(`/${baseBranch}`);
}
