import type { ThreadCostRow, UsageTokenTotals } from "@oper8/contracts/usage";

/** One stored agent turn, as the thread store holds it. */
export interface ThreadTurnRow {
  readonly threadId: string;
  readonly title: string;
  readonly projectId: string;
  readonly parentThreadId: string | null;
  readonly completedAt: string | null;
  /** The turn's `turnTokenUsage` JSON, or null when the provider reported none. */
  readonly usageJson: string | null;
  readonly model: string | null;
}

export interface TurnUsage {
  readonly model: string | null;
  readonly totals: UsageTokenTotals;
}

const count = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;

/**
 * A turn's billable tokens. Its input count includes cache reads and cache writes, and its
 * output count includes reasoning, so each is split back out before pricing.
 */
export function turnUsage(row: Pick<ThreadTurnRow, "usageJson" | "model">): TurnUsage | null {
  if (row.usageJson === null) return null;
  let usage: Record<string, unknown>;
  try {
    usage = JSON.parse(row.usageJson) as Record<string, unknown>;
  } catch {
    return null;
  }
  // A local command's counters describe its result, not model work.
  if (usage.localCommand === true) return null;
  const cached = count(usage.cachedInputTokens);
  const cacheCreation = count(usage.cacheCreationTokens);
  const other = (usage.otherUsage ?? {}) as Record<string, unknown>;
  const input = count(usage.inputTokens) + count(other.inputTokens);
  const output = count(usage.outputTokens) + count(other.outputTokens);
  if (input === 0 && output === 0) return null;
  const models = Array.isArray(usage.models) ? usage.models : [];
  const reported = models.find((model): model is string => typeof model === "string");
  return {
    model: reported ?? row.model,
    totals: {
      uncachedInputTokens: Math.max(0, input - cached - cacheCreation),
      cachedInputTokens: cached,
      cacheCreationTokens: cacheCreation,
      outputTokens: output,
      reasoningTokens: count(usage.reasoningTokens),
    },
  };
}

export type PriceTurn = (model: string, totals: UsageTokenTotals) => number | null;

/** Threads by cost, dearest first. A null price counts the turn's tokens and marks it unpriced. */
export function summarizeThreadCosts(
  rows: ReadonlyArray<ThreadTurnRow>,
  price: PriceTurn,
  limit?: number,
): {
  readonly totalCostUsd: number;
  readonly threadCount: number;
  readonly rows: ReadonlyArray<ThreadCostRow>;
} {
  const byThread = new Map<
    string,
    { -readonly [K in keyof ThreadCostRow]: ThreadCostRow[K] } & { modelSet: Set<string> }
  >();
  for (const row of rows) {
    const usage = turnUsage(row);
    if (usage === null) continue;
    let thread = byThread.get(row.threadId);
    if (thread === undefined) {
      thread = {
        threadId: row.threadId,
        title: row.title,
        projectId: row.projectId,
        parentThreadId: row.parentThreadId,
        costUsd: 0,
        turns: 0,
        unpricedTurns: 0,
        inputTokens: 0,
        outputTokens: 0,
        models: [],
        lastTurnAt: null,
        modelSet: new Set(),
      };
      byThread.set(row.threadId, thread);
    }
    const { totals } = usage;
    thread.turns += 1;
    thread.inputTokens +=
      totals.uncachedInputTokens + totals.cachedInputTokens + totals.cacheCreationTokens;
    thread.outputTokens += totals.outputTokens;
    if (usage.model !== null) thread.modelSet.add(usage.model);
    const cost = usage.model === null ? null : price(usage.model, totals);
    if (cost === null) thread.unpricedTurns += 1;
    else thread.costUsd += cost;
    if (
      row.completedAt !== null &&
      (thread.lastTurnAt === null || row.completedAt > thread.lastTurnAt)
    ) {
      thread.lastTurnAt = row.completedAt;
    }
  }
  const all = [...byThread.values()]
    .map(({ modelSet, ...thread }) => ({ ...thread, models: [...modelSet].toSorted() }))
    .toSorted(
      (left, right) => right.costUsd - left.costUsd || right.inputTokens - left.inputTokens,
    );
  return {
    totalCostUsd: all.reduce((sum, thread) => sum + thread.costUsd, 0),
    threadCount: all.length,
    rows: limit === undefined || limit === 0 ? all : all.slice(0, limit),
  };
}
