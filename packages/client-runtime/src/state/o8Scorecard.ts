import { O8_SCORECARD_WS_METHODS } from "@oper8/contracts/o8Scorecard";
import type * as Atom from "effect/reactivity/Atom";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { createEnvironmentRpcQueryAtomFamily } from "./runtime.ts";

/** What the reviews caught and what the changes cost, read only while something shows it. */
export function createO8ScorecardAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    read: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:o8-scorecard:read",
      tag: O8_SCORECARD_WS_METHODS.read,
      staleTimeMs: 30_000,
    }),
  };
}
