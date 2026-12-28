import type { EnvironmentId } from "@oper8/contracts/baseSchemas";
import type { O8ReviewLoop, O8RuleOffer } from "@oper8/contracts/o8ReviewLoop";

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
