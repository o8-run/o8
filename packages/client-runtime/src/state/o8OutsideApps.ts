import { O8_OUTSIDE_APPS_WS_METHODS } from "@oper8/contracts/o8OutsideApps";
import type * as Atom from "effect/reactivity/Atom";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

/** Which projects connected apps can see: live per environment, plus the command that sets it. */
export function createO8OutsideAppsAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    live: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:o8-outside-apps:live",
      tag: O8_OUTSIDE_APPS_WS_METHODS.subscribe,
    }),
    update: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:o8-outside-apps:update",
      tag: O8_OUTSIDE_APPS_WS_METHODS.update,
    }),
  };
}
