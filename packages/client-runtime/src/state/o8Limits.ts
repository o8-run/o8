import { O8_LIMITS_WS_METHODS } from "@oper8/contracts/o8Limits";
import type * as Atom from "effect/reactivity/Atom";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

/** The limits switch, what each job of a chat used, and what each chat used of this week. */
export function createO8LimitsAtoms<R, E>(runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>) {
  return {
    live: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:o8-limits:live",
      tag: O8_LIMITS_WS_METHODS.subscribe,
    }),
    update: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:o8-limits:update",
      tag: O8_LIMITS_WS_METHODS.update,
    }),
    jobCosts: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:o8-limits:job-costs",
      tag: O8_LIMITS_WS_METHODS.jobCosts,
    }),
    weekShares: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:o8-limits:week-shares",
      tag: O8_LIMITS_WS_METHODS.weekShares,
    }),
  };
}

/** A part of a week's limit, like "0.4%". */
export const weekShareText = (percent: number): string =>
  percent < 0.1
    ? "<0.1%"
    : `${percent.toLocaleString(undefined, { maximumFractionDigits: percent < 10 ? 1 : 0 })}%`;
