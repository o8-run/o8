/** Which pull request each turn of a chat was for, and what the pull request cost by that. */
import type { O8ScorecardCost } from "@oper8/contracts/o8Scorecard";

import { antigravityRateModel } from "../provider/Drivers/antigravityUsageReader.ts";
import { type PriceTurn, turnUsage } from "../usage/threadCosts.ts";

export interface TurnRow {
  readonly threadId: string;
  readonly startedAt: string;
  /** The message the turn answered. The loop names its own, so a fix says which review it is for. */
  readonly messageId: string | null;
  readonly usageJson: string | null;
  readonly model: string | null;
}

export interface OpenedPullRequest {
  readonly id: string;
  readonly openedAt: string;
}

export interface TurnPart {
  readonly turn: TurnRow;
  /** 1, or less when one turn opened several pull requests. */
  readonly share: number;
}

/**
 * A fix goes to the pull request it fixed. Any other turn goes to the next pull requests the chat
 * opened, in equal parts when one turn opened several. What came after the last one is left out.
 * `turns` and `opened` belong to one chat and are oldest first.
 */
export function splitTurns(
  turns: ReadonlyArray<TurnRow>,
  opened: ReadonlyArray<OpenedPullRequest>,
  fixedIn: (messageId: string) => string | null,
): ReadonlyMap<string, ReadonlyArray<TurnPart>> {
  const parts = new Map<string, Array<TurnPart>>();
  const give = (id: string, part: TurnPart) => {
    const list = parts.get(id);
    if (list === undefined) parts.set(id, [part]);
    else list.push(part);
  };
  const own: Array<TurnRow> = [];
  for (const turn of turns) {
    const fixed = turn.messageId === null ? null : fixedIn(turn.messageId);
    if (fixed === null) own.push(turn);
    else give(fixed, { turn, share: 1 });
  }
  let next = 0;
  let waiting: Array<TurnRow> = [];
  own.forEach((turn, index) => {
    waiting.push(turn);
    const until = own[index + 1]?.startedAt;
    const from = next;
    while (next < opened.length && (until === undefined || opened[next]!.openedAt < until)) next++;
    if (next === from) return;
    const share = 1 / (next - from);
    for (const { id } of opened.slice(from, next)) {
      for (const done of waiting) give(id, { turn: done, share });
    }
    waiting = [];
  });
  return parts;
}

/** Adds the turns up. The model is the one behind most of the money, or of the turns without any. */
export function costOf(
  parts: ReadonlyArray<TurnPart>,
  price: PriceTurn,
): { readonly cost: O8ScorecardCost; readonly model: string | null } {
  let usd = 0;
  let known = 0;
  let unknown = 0;
  const models = new Map<string, { usd: number; turns: number }>();
  for (const { turn, share } of parts) {
    const usage = turnUsage(turn);
    // An effort setting is part of some model names here, and no price list has those.
    const cost =
      usage === null || usage.model === null
        ? null
        : (price(usage.model, usage.totals) ??
          price(antigravityRateModel(usage.model), usage.totals));
    if (cost !== null) {
      usd += cost * share;
      known += 1;
    }
    const unpriced = usage !== null && cost === null;
    if (unpriced || leavesOut(turn.usageJson, usage !== null)) unknown += 1;
    const model = usage?.model ?? turn.model;
    if (model === null) continue;
    const name = antigravityRateModel(model);
    const sum = models.get(name) ?? { usd: 0, turns: 0 };
    models.set(name, { usd: sum.usd + (cost ?? 0) * share, turns: sum.turns + 1 });
  }
  const [most] = [...models].toSorted(
    ([, left], [, right]) => right.usd - left.usd || right.turns - left.turns,
  );
  return {
    cost: known === 0 ? { usd: null, atLeast: false } : { usd, atLeast: unknown > 0 },
    model: most?.[0] ?? null,
  };
}

/** Whether a turn's report leaves out work it did. A local command or an empty turn did none. */
const leavesOut = (usageJson: string | null, counted: boolean) => {
  if (usageJson === null) return true;
  try {
    const usage = JSON.parse(usageJson) as { usageStatus?: unknown; localCommand?: unknown };
    if (counted) return usage.usageStatus === "partial";
    return usage.localCommand !== true && usage.usageStatus !== "complete";
  } catch {
    return true;
  }
};
