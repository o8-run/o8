import type { EnvironmentId } from "@oper8/contracts/baseSchemas";
import type { EnvironmentMachineKind } from "@oper8/contracts/environment";
import {
  USAGE_CONTRACT_VERSION,
  UsageProviderKind,
  type UsageSummary,
} from "@oper8/contracts/usage";
import type { WrappedHistory } from "@oper8/contracts/wrapped";
import * as Schema from "effect/Schema";

import { type ComputerUsage, usageByComputer } from "./usageMerge.ts";

export interface WrappedMachine {
  readonly id: string;
  readonly label: string;
  readonly kind: EnvironmentMachineKind;
  /** API-price USD of what oper8 ran. */
  readonly oper8Usd: number;
  /** API-price USD in every tool, or oper8's alone when nothing else could be read. */
  readonly usd: number;
  readonly countsOtherTools: boolean;
  /** False when more was spent there than could be counted, which also makes the share wrong. */
  readonly isComplete: boolean;
}

export interface WrappedMachines {
  /** Most first. */
  readonly list: ReadonlyArray<WrappedMachine>;
  readonly oper8Usd: number;
  readonly usd: number;
  readonly countsOtherTools: boolean;
  /** False when a machine is missing here or has more than could be counted. */
  readonly isComplete: boolean;
}

export interface WrappedMachineSource {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly kind: EnvironmentMachineKind;
  readonly history: WrappedHistory;
  /** Null when its usage was not read. */
  readonly usage: UsageSummary | null;
  /** At least one agent there may not be read, by an answer or for want of one. */
  readonly hasUnreadAgents: boolean;
}

/** What oper8 ran as the history shows it, or all of it for a provider whose sessions have no known id. */
const knownUsd = (spend: { readonly usd: number; readonly oper8Usd: number } | undefined) =>
  spend === undefined ? 0 : spend.oper8Usd > 0 ? spend.oper8Usd : spend.usd;

const NOT_READ: ComputerUsage["spend"] = new Map();

/** Prices and rounding differ a little between a turn's counts and the history on disk. */
const LEAST_KNOWN_SHARE = 0.9;

const isUsageProvider = Schema.is(UsageProviderKind);

/** The provider whose history on disk holds a driver's sessions too. */
function usageProviderOf(driver: string): UsageProviderKind | null {
  const provider = driver === "claudeAgent" ? "claude" : driver;
  return isUsageProvider(provider) ? provider : null;
}

/** When oper8 first stored what a turn cost. Earlier spend has no oper8 side to compare. */
export const wrappedSpendSince = (histories: ReadonlyArray<WrappedHistory>): number | null => {
  const starts = histories.flatMap(({ spend }) => (spend && spend.since > 0 ? [spend.since] : []));
  return starts.length === 0 ? null : Math.min(...starts);
};

/**
 * What each computer spent. A provider's history on disk includes the sessions oper8 ran, so the
 * larger of the two counts, never their sum. It also has the subagents those sessions started,
 * which oper8's own turns lack, while the turns have sessions since deleted from disk.
 */
export function wrappedMachines(
  sources: ReadonlyArray<WrappedMachineSource>,
): WrappedMachines | undefined {
  // A thread moved between machines is on both. It counts where it cost more, as in the report.
  const claims = new Map<string, { source: WrappedMachineSource; driver: string; usd: number }>();
  for (const source of sources) {
    const { threads, models, spend } = source.history;
    for (const { t, m, d = "", usd } of spend?.items ?? []) {
      const key = `${threads[t]}\n${m === undefined ? "" : models[m]?.name}\n${d}`;
      const claim = claims.get(key);
      if (!claim || usd > claim.usd) claims.set(key, { source, driver: d, usd });
    }
  }
  const computers = usageByComputer(
    sources.flatMap(({ environmentId, label, usage }) =>
      usage === null ? [] : [{ environmentId, label, summary: usage }],
    ),
    USAGE_CONTRACT_VERSION,
  );
  const grouped = new Set(computers.flatMap(({ environmentIds }) => environmentIds));
  const groups = [
    ...computers,
    ...sources.flatMap(({ environmentId }) =>
      grouped.has(environmentId) ? [] : [{ environmentIds: [environmentId], spend: NOT_READ }],
    ),
  ];

  const list = groups
    .map(({ environmentIds, spend }): WrappedMachine => {
      const inOper8 = new Map<UsageProviderKind | null, number>();
      const byEnvironment = new Map(environmentIds.map((id) => [id, 0]));
      for (const { source, driver, usd } of claims.values()) {
        const known = byEnvironment.get(source.environmentId);
        if (known === undefined) continue;
        byEnvironment.set(source.environmentId, known + usd);
        const provider = usageProviderOf(driver);
        inOper8.set(provider, (inOper8.get(provider) ?? 0) + usd);
      }
      let oper8Usd = 0;
      let usd = 0;
      for (const provider of new Set([...inOper8.keys(), ...spend.keys()])) {
        const onDisk = provider === null ? undefined : spend.get(provider);
        const ran = Math.max(inOper8.get(provider) ?? 0, onDisk?.oper8Usd ?? 0);
        oper8Usd += ran;
        usd += Math.max(ran, onDisk?.usd ?? 0);
      }
      // One computer can run several servers. It goes by the name of the one used most.
      const [busiest] = Array.from(byEnvironment).sort((a, b) => b[1] - a[1])[0]!;
      const { label, kind } = sources.find(({ environmentId }) => environmentId === busiest)!;
      return {
        id: busiest,
        label,
        kind,
        oper8Usd,
        usd,
        countsOtherTools: spend.size > 0,
        isComplete:
          spend.size > 0 &&
          !sources.some(
            ({ environmentId, hasUnreadAgents }) =>
              hasUnreadAgents && environmentIds.includes(environmentId),
          ) &&
          // History that lacks what oper8 itself ran was deleted or not read, and so may be the rest.
          Array.from(inOper8).every(
            ([provider, ran]) =>
              provider === null ||
              ran < 1 ||
              knownUsd(spend.get(provider)) >= ran * LEAST_KNOWN_SHARE,
          ),
      };
    })
    .filter(({ usd }) => usd >= 1)
    .sort((a, b) => b.usd - a.usd);
  if (list.length === 0) return undefined;
  return {
    list,
    oper8Usd: list.reduce((total, { oper8Usd }) => total + oper8Usd, 0),
    usd: list.reduce((total, { usd }) => total + usd, 0),
    countsOtherTools: list.some(({ countsOtherTools }) => countsOtherTools),
    // An older oper8 cannot say what its turns cost.
    isComplete:
      list.every(({ isComplete }) => isComplete) &&
      sources.every(({ history }) => history.spend !== undefined),
  };
}
