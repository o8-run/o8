/** What the reviews caught, counted by pull request so a finding that still stands counts once. */
import type { O8ReviewLoop } from "@oper8/contracts/o8ReviewLoop";
import type {
  O8Scorecard,
  O8ScorecardChange,
  O8ScorecardCost,
  O8ScorecardModel,
} from "@oper8/contracts/o8Scorecard";

export interface ChangeCosts {
  readonly author: O8ScorecardCost;
  readonly authorModel: string | null;
  readonly reviewer: O8ScorecardCost;
}

const median = (values: ReadonlyArray<number>): number | null => {
  if (values.length === 0) return null;
  const sorted = values.toSorted((left, right) => left - right);
  const middle = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
};

const isWhole = (cost: O8ScorecardCost): cost is O8ScorecardCost & { readonly usd: number } =>
  cost.usd !== null && !cost.atLeast;

export function changeOf(loop: O8ReviewLoop, costs: ChangeCosts): O8ScorecardChange {
  const found = (severity: "blocker" | "major") =>
    loop.rounds.some((round) => round.findings.some((finding) => finding.severity === severity));
  const mustFix = found("blocker");
  const merged = loop.status === "merged";
  return {
    projectId: loop.projectId,
    host: loop.host,
    repository: loop.repository,
    number: loop.number,
    url: loop.url,
    title: loop.title,
    authorThreadId: loop.reviewOnly === true ? null : loop.authorThreadId,
    reviewerThreadId: loop.reviewerThreadId,
    authorModel: costs.authorModel,
    reviewerModel: loop.reviewerModel?.model ?? null,
    serious: mustFix || found("major"),
    mustFix,
    merged,
    mergedItself: merged && loop.mergesItself === true,
    // A review that ended says how. One cut short by the merge never got to.
    mergedEarly: merged && loop.readyReason === null,
    // Nothing writes to a merged loop again, so its last change is the merge.
    minutesToMerge: merged
      ? (Date.parse(loop.updatedAt) - Date.parse(loop.createdAt)) / 60_000
      : null,
    author: costs.author,
    reviewer: costs.reviewer,
  };
}

const totalOf = ({ author, reviewer }: O8ScorecardChange) =>
  isWhole(author) && isWhole(reviewer) ? author.usd + reviewer.usd : null;

function byModel(
  changes: ReadonlyArray<O8ScorecardChange>,
  modelOf: (change: O8ScorecardChange) => string | null,
  usdOf: (change: O8ScorecardChange) => number | null,
): ReadonlyArray<O8ScorecardModel> {
  const groups = Map.groupBy(changes, modelOf);
  return [...groups]
    .flatMap(([model, group]) =>
      model === null
        ? []
        : [
            {
              model,
              changes: group.length,
              serious: group.filter((change) => change.serious).length,
              mustFix: group.filter((change) => change.mustFix).length,
              usualUsd: median(group.map(usdOf).filter((usd) => usd !== null)),
            },
          ],
    )
    .toSorted((left, right) => right.changes - left.changes);
}

export function scorecardOf(changes: ReadonlyArray<O8ScorecardChange>): O8Scorecard {
  const merged = changes.filter((change) => change.merged);
  const whole = merged.filter((change) => totalOf(change) !== null);
  const usual = (usdOf: (change: O8ScorecardChange) => number | null) =>
    median(whole.map(usdOf).filter((usd) => usd !== null));
  const reviewerUsd = (change: O8ScorecardChange) =>
    isWhole(change.reviewer) ? change.reviewer.usd : null;
  const reviews = changes.map((change) => change.reviewer);
  const priced = reviews.flatMap(({ usd }) => (usd === null ? [] : [usd]));
  const serious = changes.filter((change) => change.serious).length;
  return {
    changes: changes.toReversed(),
    usualMinutesToMerge: median(merged.flatMap(({ minutesToMerge }) => minutesToMerge ?? [])),
    costed: whole.length,
    usualUsd: usual(totalOf),
    usualAuthorUsd: usual((change) => change.author.usd),
    usualReviewerUsd: usual((change) => change.reviewer.usd),
    usdPerSerious: {
      usd:
        serious === 0 || priced.length === 0
          ? null
          : priced.reduce((sum, usd) => sum + usd, 0) / serious,
      atLeast: !reviews.every(isWhole),
    },
    reviewers: byModel(changes, (change) => change.reviewerModel, reviewerUsd),
    authors: byModel(merged, (change) => change.authorModel, totalOf),
  };
}
