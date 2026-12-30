/** Splits a chat's stored turns into jobs, and says how much of a week's limit each one used. */
import type { RunId, ThreadId } from "@oper8/contracts/baseSchemas";
import type { O8JobCost } from "@oper8/contracts/o8Limits";

import { antigravityRateModel } from "../provider/Drivers/antigravityUsageReader.ts";
import { type PriceTurn, turnUsage } from "../usage/threadCosts.ts";

export interface CostTurn {
  readonly threadId: ThreadId;
  readonly runId: RunId | null;
  readonly instanceId: string | null;
  readonly startedAt: string;
  readonly completedAt: string | null;
  readonly usageJson: string | null;
  readonly model: string | null;
}

/** A job: one run of the chat, and what its helpers did before the next run began. */
export interface JobRun {
  readonly runId: RunId;
  readonly instanceId: string | null;
  readonly startedAt: string;
}

/** What a turn cost, counted the way the limits count it. Null when that is not known. */
export interface TurnCost {
  readonly usd: number;
  readonly counted: number;
}

export type CountsAs = (instanceId: string, at: number) => number;

/** An effort setting is part of some model names here, and no price list has those. */
const costOf = (turn: CostTurn, price: PriceTurn, countsAs: CountsAs): TurnCost | null => {
  const usage = turnUsage(turn);
  if (usage === null || usage.model === null) return null;
  const usd =
    price(usage.model, usage.totals) ?? price(antigravityRateModel(usage.model), usage.totals);
  if (usd === null) return null;
  const at = Date.parse(turn.completedAt ?? turn.startedAt);
  return { usd, counted: usd * (turn.instanceId === null ? 1 : countsAs(turn.instanceId, at)) };
};

const round = (value: number): number => Math.round(value * 1_000) / 1_000;

const leftOut = (usageJson: string | null): boolean => {
  if (usageJson === null) return true;
  try {
    const usage = JSON.parse(usageJson) as { usageStatus?: unknown; localCommand?: unknown };
    return usage.usageStatus === "partial" && usage.localCommand !== true;
  } catch {
    return true;
  }
};

/** What an account's turns cost in all, as the limits count it. */
export const countedTotal = (
  turns: ReadonlyArray<CostTurn>,
  price: PriceTurn,
  countsAs: CountsAs,
): number => turns.reduce((sum, turn) => sum + (costOf(turn, price, countsAs)?.counted ?? 0), 0);

/**
 * `runs` belong to one chat, oldest first; `turns` are its own and its helpers'. Only what a job
 * used of its own account counts toward its percent, since helpers may run on another one.
 */
export function jobCostsOf(input: {
  readonly threadId: ThreadId;
  readonly runs: ReadonlyArray<JobRun>;
  readonly turns: ReadonlyArray<CostTurn>;
  readonly price: PriceTurn;
  readonly countsAs: CountsAs;
  /** What one percent of a week stands for on that account, or null when nobody knows yet. */
  readonly onePercent: (instanceId: string) => number | null;
}): ReadonlyArray<O8JobCost> {
  const { runs } = input;
  const own = new Map(runs.map((run, index) => [run.runId as string, index]));
  const runAt = (startedAt: string) => runs.findLastIndex((run) => run.startedAt <= startedAt);
  const parts = runs.map(() => ({
    usd: 0,
    counted: 0,
    turns: 0,
    atLeast: false,
    helpers: new Set<string>(),
  }));
  for (const turn of input.turns) {
    const mine = turn.threadId === input.threadId;
    const index = mine && turn.runId !== null ? (own.get(turn.runId) ?? -1) : runAt(turn.startedAt);
    const part = parts[index];
    if (part === undefined) continue;
    if (!mine) part.helpers.add(turn.threadId);
    const cost = costOf(turn, input.price, input.countsAs);
    if (cost === null) {
      part.atLeast ||= leftOut(turn.usageJson);
      continue;
    }
    part.turns += 1;
    part.usd += cost.usd;
    if (turn.instanceId === runs[index]!.instanceId) part.counted += cost.counted;
    part.atLeast ||= leftOut(turn.usageJson);
  }
  return runs.flatMap((run, index) => {
    const part = parts[index]!;
    const onePercent = run.instanceId === null ? null : input.onePercent(run.instanceId);
    if (part.turns === 0 || onePercent === null || onePercent <= 0) return [];
    return [
      {
        runId: run.runId,
        weekPercent: round(part.counted / onePercent),
        usd: round(part.usd),
        atLeast: part.atLeast,
        helpers: part.helpers.size,
      },
    ];
  });
}

/** What each chat used of the running week, dearest first. */
export function weekSharesOf(
  turns: ReadonlyArray<CostTurn>,
  price: PriceTurn,
  countsAs: CountsAs,
  onePercent: (instanceId: string) => number | null,
): ReadonlyArray<{ readonly threadId: ThreadId; readonly weekPercent: number }> {
  const byThread = new Map<ThreadId, number>();
  for (const turn of turns) {
    const one = turn.instanceId === null ? null : onePercent(turn.instanceId);
    const cost = costOf(turn, price, countsAs);
    if (one === null || one <= 0 || cost === null) continue;
    byThread.set(turn.threadId, (byThread.get(turn.threadId) ?? 0) + cost.counted / one);
  }
  return [...byThread]
    .map(([threadId, weekPercent]) => ({ threadId, weekPercent: round(weekPercent) }))
    .toSorted((left, right) => right.weekPercent - left.weekPercent);
}
