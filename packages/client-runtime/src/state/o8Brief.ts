import { O8_BRIEF_WS_METHODS } from "@oper8/contracts/o8Brief";
import type * as Atom from "effect/reactivity/Atom";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

/** A chat's one-page brief, and what the person can do with it. */
export function createO8BriefAtoms<R, E>(runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>) {
  return {
    live: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:o8-brief:live",
      tag: O8_BRIEF_WS_METHODS.subscribe,
    }),
    strike: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:o8-brief:strike",
      tag: O8_BRIEF_WS_METHODS.strike,
    }),
    request: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:o8-brief:request",
      tag: O8_BRIEF_WS_METHODS.request,
    }),
    carryOn: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:o8-brief:carry-on",
      tag: O8_BRIEF_WS_METHODS.carryOn,
    }),
  };
}
