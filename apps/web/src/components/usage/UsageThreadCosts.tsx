import { scopeThreadRef } from "@oper8/client-runtime/environment";
import { weekShareText } from "@oper8/client-runtime/state/o8-limits";
import type { EnvironmentId } from "@oper8/contracts/baseSchemas";
import type { ThreadCostRow } from "@oper8/contracts/usage";
import { ThreadId } from "@oper8/contracts/baseSchemas";
import { useNavigate } from "@tanstack/react-router";
import { part, plural, T, useGT, useMessages } from "gt-react";

import { o8Limits } from "../../state/o8Limits";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { buildThreadRouteParams } from "../../threadRoutes";

const SHOWN_THREADS = 25;

function formatCost(costUsd: number): string {
  const digits = costUsd > 0 && costUsd < 1 ? 3 : 2;
  return `$${costUsd.toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

function formatTokens(tokens: number): string {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M`;
  if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}k`;
  return String(tokens);
}

/** What each chat used of the running week's limit, by chat. */
function useWeekShares(environmentId: EnvironmentId | null): ReadonlyMap<string, number> {
  const { data } = useEnvironmentQuery(
    environmentId === null ? null : o8Limits.weekShares({ environmentId, input: {} }),
  );
  return new Map(data?.threads.map(({ threadId, weekPercent }) => [threadId, weekPercent]));
}

/**
 * oper8's cost ledger: what each thread's agent turns cost in the shown window, dearest first,
 * priced from the tokens the turns reported with the same rates as the charts above.
 */
export function UsageThreadCosts(props: {
  readonly environmentId: EnvironmentId | null;
  readonly sinceTime: string;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const { data, error } = useEnvironmentQuery(
    props.environmentId === null
      ? null
      : serverEnvironment.threadCosts({
          environmentId: props.environmentId,
          input: { sinceTime: props.sinceTime, limit: SHOWN_THREADS },
        }),
    m,
  );
  const shares = useWeekShares(props.environmentId);
  if (props.environmentId === null || error || !data || data.rows.length === 0) return null;
  const environmentId = props.environmentId;
  const open = (row: ThreadCostRow) =>
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(environmentId, ThreadId.make(row.threadId))),
    });

  return (
    <section className="mt-8">
      <div className="mb-2 flex items-baseline justify-between gap-3">
        <h2 className="text-sm font-medium text-foreground">
          <T>Cost by thread</T>
        </h2>
        <span className="text-xs text-muted-foreground tabular-nums">
          {gt`${{ total: formatCost(data.totalCostUsd) }} across ${plural({ count: data.threadCount }, { one: part`${{ count: data.threadCount }} thread`, other: part`${{ count: data.threadCount }} threads` })}`}
        </span>
      </div>
      <div className="overflow-hidden rounded-xl border border-border/60">
        {data.rows.map((row) => (
          <button
            key={row.threadId}
            type="button"
            onClick={() => open(row)}
            className="flex w-full items-center gap-3 border-b border-border/40 px-3 py-2 text-left last:border-b-0 hover:bg-accent/40"
          >
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm text-foreground">
                {row.parentThreadId ? "↳ " : ""}
                {row.title || gt`Untitled thread`}
              </span>
              <span className="block truncate text-xs text-muted-foreground">
                {gt`${plural({ turns: row.turns }, { one: part`${{ turns: row.turns }} turn`, other: part`${{ turns: row.turns }} turns` })} · ${{ input: formatTokens(row.inputTokens) }} in · ${{ output: formatTokens(row.outputTokens) }} out`}
                {row.models.length > 0 ? ` · ${row.models.join(", ")}` : ""}
              </span>
            </span>
            {shares.has(row.threadId) ? (
              <span className="shrink-0 text-right text-xs text-muted-foreground tabular-nums">
                {gt`${{ share: weekShareText(shares.get(row.threadId)!) }} of this week`}
              </span>
            ) : null}
            <span className="min-w-14 shrink-0 text-right text-sm text-foreground tabular-nums">
              {row.unpricedTurns === row.turns ? gt`No price` : formatCost(row.costUsd)}
              {row.unpricedTurns > 0 && row.unpricedTurns < row.turns ? "+" : ""}
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}
