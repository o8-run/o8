import type { AssetResource } from "@oper8/contracts/assets";
import type { EnvironmentId } from "@oper8/contracts/baseSchemas";
import {
  type O8ReviewFinding,
  type O8ReviewFix,
  type O8ReviewLoop,
  type O8ReviewPicture,
  type O8ReviewRepair,
  type O8ReviewRound,
  type O8ReviewTest,
  type O8RuleOffer,
  o8ReviewPicturesNow,
  o8ReviewRepairNow,
  o8ReviewTestRuns,
} from "@oper8/contracts/o8ReviewLoop";
import * as Atom from "effect/reactivity/Atom";

import type { EnvironmentPullRequestEntry } from "./pullRequestListMerge.ts";

export interface EnvironmentO8Review {
  readonly environmentId: EnvironmentId;
  readonly loop: O8ReviewLoop;
}

export interface EnvironmentO8RuleOffer {
  readonly environmentId: EnvironmentId;
  readonly offer: O8RuleOffer;
}

const ENDED: ReadonlySet<O8ReviewLoop["status"]> = new Set(["merged", "closed"]);
/** The latest merges the owner did not make, so they can see what went in. */
const MOST_MERGED = 5;

/** A pass that the loop merges by itself is not the owner's move. */
const waitsForOwner = ({ status, mergesItself }: O8ReviewLoop) =>
  status === "failed" || (status === "awaiting-approval" && mergesItself !== true);

const keyOf = (pullRequest: Pick<O8ReviewLoop, "host" | "repository" | "number">) =>
  `${pullRequest.host}/${pullRequest.repository}#${pullRequest.number}`.toLowerCase();

/** Ready to merge first, then what needs a decision, then what stopped. */
const rank = ({ status, readyReason }: O8ReviewLoop) =>
  status === "failed" ? 2 : readyReason === "passed" ? 0 : 1;

/** Someone's finished work first, then drafts, then what a bot opened. */
const entryRank = ({ author, isDraft }: EnvironmentPullRequestEntry) =>
  author?.isBot === true ? 2 : isDraft ? 1 : 0;

/** Every review by whose move it is, and the open pull requests that nobody has reviewed. */
export function groupO8Reviews(
  reviews: ReadonlyArray<EnvironmentO8Review>,
  open: ReadonlyArray<EnvironmentPullRequestEntry>,
) {
  const newest = [...reviews].sort((left, right) =>
    right.loop.updatedAt.localeCompare(left.loop.updatedAt),
  );
  const active = newest.filter(({ loop }) => !ENDED.has(loop.status));
  const reviewed = new Set(active.map(({ loop }) => keyOf(loop)));
  return {
    waiting: active
      .filter(({ loop }) => waitsForOwner(loop))
      .sort((left, right) => rank(left.loop) - rank(right.loop)),
    running: active.filter(({ loop }) => !waitsForOwner(loop)),
    merged: newest
      .filter(({ loop }) => loop.status === "merged" && loop.mergesItself === true)
      .slice(0, MOST_MERGED),
    unreviewed: open
      .filter((entry) => entry.state === "open" && !reviewed.has(keyOf(entry)))
      .sort((left, right) => entryRank(left) - entryRank(right)),
  };
}

/** Without the "fix(area):" that commit titles start with, which leaves no room for the rest. */
export const plainTitle = (title: string) => {
  const plain = title.replace(/^[a-z]+(\([^)]*\))?!?:\s+/, "");
  return plain.charAt(0).toUpperCase() + plain.slice(1);
};

/** Put away on this client: hides at once, and still works on a server that cannot keep it. */
export const dismissedO8ReviewsAtom = Atom.make<ReadonlySet<string>>(new Set<string>()).pipe(
  Atom.keepAlive,
  Atom.withLabel("o8-dismissed-reviews"),
);

const dismissKeyOf = ({ id, updatedAt }: O8ReviewLoop) => `${id}:${updatedAt}`;

export const withO8ReviewDismissed = (dismissed: ReadonlySet<string>, loop: O8ReviewLoop) =>
  new Set(dismissed).add(dismissKeyOf(loop));

export const isO8ReviewDismissed = (dismissed: ReadonlySet<string>, loop: O8ReviewLoop) =>
  loop.status === "failed" && (loop.putAway === true || dismissed.has(dismissKeyOf(loop)));

/** One thing to know before deciding about a review. "small" is what a pass leaves open. */
export type O8ReviewFact = { readonly tone: "good" | "waits" | "bad" | "small" } & (
  | { readonly says: "test"; readonly outcome: O8ReviewTest["outcome"] }
  | { readonly says: "breaks-noticed"; readonly count: number }
  | { readonly says: "break-missed"; readonly what: string }
  | { readonly says: "found"; readonly found: number; readonly fixed: number }
  | { readonly says: "open"; readonly id: string; readonly title: string }
  | { readonly says: "more-open"; readonly count: number }
  | { readonly says: "asked"; readonly met: "partly" | "no"; readonly note: string }
  | {
      readonly says: "repair";
      readonly kind: O8ReviewRepair["kind"];
      readonly how: string | null;
    }
  | { readonly says: "changed-since" }
  | { readonly says: "reason"; readonly text: string; readonly details: string }
);

/** Only open findings and missed mistakes come more than once. */
export const o8ReviewFactKey = (fact: O8ReviewFact) =>
  fact.says === "open" ? fact.id : fact.says === "break-missed" ? fact.what : fact.says;

/** What a card that lists every finding, under a headline that counts them, says already. */
export const isO8ReviewListed = ({ says }: O8ReviewFact) =>
  says === "open" || says === "more-open" || says === "found" || says === "changed-since";

const OPEN_FINDINGS_SHOWN = 3;

/** What the owner decides about, with the facts in the order to read them. */
export function describeO8Review(loop: O8ReviewLoop) {
  const waiting = loop.status === "awaiting-approval";
  const passed = waiting && loop.readyReason === "passed";
  const test = loop.test?.headSha === loop.headSha ? loop.test : undefined;
  const testFailed = test !== undefined && test.outcome !== null && test.outcome !== "passed";
  const [reason = "", ...details] = (loop.error ?? "").split("\n");
  // The loop's own reason for a wait may be the test already.
  const reasonIsTest = /^Its test|^It conflicts/.test(reason);
  const last = loop.rounds.at(-1);
  const found = loop.rounds.reduce((sum, { findings }) => sum + findings.length, 0);
  const fixed = loop.rounds
    .flatMap(({ fixes }) => fixes)
    .filter(({ outcome }) => outcome === "fixed").length;
  const open = (last?.findings ?? []).filter(
    ({ id }) => last?.fixes.find(({ findingId }) => findingId === id)?.outcome !== "fixed",
  );
  const asked = last?.asked;
  const repair = loop.repairs?.findLast(({ headSha }) => headSha === loop.headSha);

  const facts: Array<O8ReviewFact> = [];
  const changed = waiting && loop.newerSha !== undefined;
  if (changed) facts.push({ tone: "waits", says: "changed-since" });
  if (test !== undefined && !(testFailed && reasonIsTest)) {
    facts.push({
      tone: test.outcome === null ? "waits" : testFailed ? "bad" : "good",
      says: "test",
      outcome: test.outcome,
    });
  }
  const breaks = test?.breaks ?? [];
  const missed = breaks.filter(({ noticed }) => noticed === false);
  const count = breaks.filter(({ noticed }) => noticed === true).length;
  if (missed.length === 0 && count > 0) {
    facts.push({ tone: "good", says: "breaks-noticed", count });
  }
  // The loop's own reason names them once it stopped trying.
  for (const { what } of /^Its tests did not notice/.test(reason) ? [] : missed) {
    facts.push({ tone: "bad", says: "break-missed", what });
  }
  if (last?.verdict != null && open.length === 0) {
    facts.push({ tone: "good", says: "found", found, fixed: Math.min(found, fixed) });
  }
  // A review passes with small things left, and the owner decides whether those matter.
  const tone = passed ? "small" : "bad";
  for (const { id, title } of open.slice(0, OPEN_FINDINGS_SHOWN)) {
    facts.push({ tone, says: "open", id, title });
  }
  if (open.length > OPEN_FINDINGS_SHOWN) {
    facts.push({ tone, says: "more-open", count: open.length - OPEN_FINDINGS_SHOWN });
  }
  if (asked !== undefined && asked.met !== "yes") {
    facts.push({ tone: "bad", says: "asked", met: asked.met, note: asked.note.trim() });
  }
  if (repair?.pushed === false && loop.error === null) {
    facts.push({ tone: "bad", says: "repair", kind: repair.kind, how: repair.how });
  }
  if (loop.error !== null) {
    facts.push({
      tone: loop.status === "failed" ? "bad" : "waits",
      says: "reason",
      text: reason,
      details: details.join(" "),
    });
  }
  return {
    waiting,
    /** Newer commits came in, so there is nothing to merge before they are reviewed. */
    changed,
    /** The last round left something without a fix. */
    hasOpen: open.length > 0,
    /** What a merge now would do in spite of. Null is a clean pass. */
    risk: !passed
      ? ("not-passed" as const)
      : testFailed
        ? ("test-failed" as const)
        : o8ReviewTestRuns(loop)
          ? ("test-runs" as const)
          : null,
    /** Empty once it changed: the review speaks of what was there before. */
    summary: changed ? "" : (last?.summary.trim() ?? ""),
    facts,
    /** The chat to read about it in. */
    chat: loop.reviewOnly === true ? loop.reviewerThreadId : loop.authorThreadId,
  };
}

/** Whose turn a review is, or how it ended, in the one line that matters most. */
export type O8ReviewHeadline =
  | { readonly says: "reading" | "checking-fixes" | "testing" | "merges-itself" }
  | { readonly says: "fixing"; readonly count: number }
  | { readonly says: "repairing"; readonly kind: O8ReviewRepair["kind"] }
  | { readonly says: "changed-since" | "nothing-changed" | "needs-you" | "ready" }
  /** "small" are notes on a pass: it may merge with them. */
  | { readonly says: "left" | "small-left"; readonly count: number }
  | { readonly says: "merging" | "merged" | "merged-itself" | "closed" | "stopped" };

/** The last round with a verdict: the one being read has nothing to tell yet. */
const lastRead = ({ rounds }: O8ReviewLoop) => rounds.findLast(({ verdict }) => verdict !== null);

const fixOf = ({ fixes }: O8ReviewRound, { id }: O8ReviewFinding) =>
  fixes.find(({ findingId }) => findingId === id);

export function o8ReviewHeadline(loop: O8ReviewLoop): O8ReviewHeadline {
  const last = lastRead(loop);
  const open = last?.findings.filter((finding) => fixOf(last, finding)?.outcome !== "fixed") ?? [];
  switch (loop.status) {
    case "reviewing":
      return { says: last === undefined ? "reading" : "checking-fixes" };
    case "fixing": {
      const repair = o8ReviewRepairNow(loop);
      return repair === null
        ? { says: "fixing", count: last?.findings.length ?? 0 }
        : { says: "repairing", kind: repair.kind };
    }
    case "awaiting-approval":
      if (loop.newerSha !== undefined) return { says: "changed-since" };
      if (o8ReviewTestRuns(loop)) return { says: "testing" };
      if (loop.mergesItself === true) return { says: "merges-itself" };
      if (loop.readyReason === "author-pushed-nothing") return { says: "nothing-changed" };
      if (loop.readyReason === "passed") {
        if (loop.error !== null) return { says: "needs-you" };
        return open.length === 0 ? { says: "ready" } : { says: "small-left", count: open.length };
      }
      return open.length === 0 ? { says: "needs-you" } : { says: "left", count: open.length };
    case "merging":
      return { says: "merging" };
    case "merged":
      return { says: loop.mergesItself === true ? "merged-itself" : "merged" };
    case "closed":
      return { says: "closed" };
    case "failed":
      return { says: "stopped" };
  }
}

/** One thing a review found, and what became of it. */
export interface O8ReviewPoint {
  readonly finding: O8ReviewFinding;
  readonly fix: O8ReviewFix | undefined;
  /**
   * "checking": newer commits may have settled it, and nobody has looked yet. "settled": a later
   * round looked and did not bring it up again, which the reviewer must do with what still stands.
   */
  readonly state: "open" | "fixing" | "checking" | "fixed" | "declined" | "settled";
}

const SEVERITY_ORDER: Record<O8ReviewFinding["severity"], number> = {
  blocker: 0,
  major: 1,
  minor: 2,
};

/** A review in the order its owner reads it: the last round, then what is behind it. */
export function readO8Review(loop: O8ReviewLoop) {
  const now = lastRead(loop);
  const unanswered =
    loop.status === "fixing" && o8ReviewRepairNow(loop) === null
      ? "fixing"
      : loop.status === "reviewing" || loop.newerSha !== undefined
        ? "checking"
        : "open";
  const read = (round: O8ReviewRound) => ({
    round,
    points: round.findings
      .map((finding): O8ReviewPoint => {
        const fix = fixOf(round, finding);
        return {
          finding,
          fix,
          state: fix?.outcome ?? (round === now ? unanswered : "settled"),
        };
      })
      .sort(
        (left, right) =>
          SEVERITY_ORDER[left.finding.severity] - SEVERITY_ORDER[right.finding.severity],
      ),
  });
  const earlier = loop.rounds
    .filter((round) => round !== now && round.verdict !== null)
    .map(read)
    .reverse();
  return {
    now: now === undefined ? null : read(now),
    /** Newest first. */
    earlier,
    earlierCount: earlier.reduce((sum, { points }) => sum + points.length, 0),
  };
}

/** One picture of a pair. "removed" and "new" have no other side. */
export interface O8PictureSide {
  readonly side: "before" | "after" | "removed" | "new";
  readonly file: Extract<AssetResource, { readonly _tag: "media-file" }>;
}

const shapeOf = ({ width, height }: O8ReviewPicture) => width / height;

/** What a passed change looks like before and after. Null when there is nothing to say about it. */
export function describeO8Pictures(loop: O8ReviewLoop) {
  const pictures = o8ReviewPicturesNow(loop);
  const threadId = loop.reviewerThreadId;
  if (pictures === null || threadId === null) return null;
  const { pairs, note, endedAt } = pictures;
  if (endedAt === null) {
    return loop.status === "awaiting-approval" ? { state: "taking" as const } : null;
  }
  if (pairs.length === 0) return note === null ? null : { state: "none" as const, why: note };
  const sideOf = (picture: O8ReviewPicture | null, side: O8PictureSide["side"]) =>
    picture === null
      ? []
      : [{ side, file: { _tag: "media-file" as const, threadId, path: picture.path } }];
  return {
    state: "taken" as const,
    note,
    pairs: pairs.map(({ shows, before, after }) => ({
      shows,
      /** Width over height, the same for both sides so that they line up. */
      shape: Math.max(...[before, after].flatMap((side) => (side === null ? [] : shapeOf(side)))),
      sides: [
        ...sideOf(before, after === null ? "removed" : "before"),
        ...sideOf(after, before === null ? "new" : "after"),
      ] satisfies ReadonlyArray<O8PictureSide>,
    })),
  };
}
