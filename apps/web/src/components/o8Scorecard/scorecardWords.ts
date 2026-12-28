import type { O8ScorecardChange } from "@oper8/contracts/o8Scorecard";
import { formatUsd } from "@oper8/shared/usageFormat";
import { useGT, useLocale } from "gt-react";

export const knownUsd = ({ author, reviewer }: O8ScorecardChange) =>
  (author.usd ?? 0) + (reviewer.usd ?? 0);

/** How the scorecard says a time and a cost, with what is not known said as such. */
export function useScorecardWords() {
  const gt = useGT();
  const locale = useLocale();
  return {
    minutes: (minutes: number | null) => {
      if (minutes === null) return gt`Not known`;
      if (minutes < 90) return gt`${{ count: Math.max(1, Math.round(minutes)) }} min`;
      if (minutes < 48 * 60) return gt`${{ count: Math.round(minutes / 60) }} hours`;
      return gt`${{ count: Math.round(minutes / 60 / 24) }} days`;
    },
    cost: (change: O8ScorecardChange) => {
      const { author, reviewer } = change;
      if (author.usd === null && reviewer.usd === null) return gt`Cost not known`;
      const cost = formatUsd(knownUsd(change), locale);
      return author.usd === null || reviewer.usd === null || author.atLeast || reviewer.atLeast
        ? gt`At least ${{ cost }}`
        : cost;
    },
  };
}
