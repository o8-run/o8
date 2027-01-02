import { O8_COMPUTER_USE_WS_METHODS } from "@oper8/contracts/o8ComputerUse";
import type * as Atom from "effect/reactivity/Atom";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

export function createO8ComputerUseAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    live: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:o8-computer-use:live",
      tag: O8_COMPUTER_USE_WS_METHODS.subscribe,
    }),
    updateSettings: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:o8-computer-use:update-settings",
      tag: O8_COMPUTER_USE_WS_METHODS.updateSettings,
    }),
    launchChrome: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:o8-computer-use:launch-chrome",
      tag: O8_COMPUTER_USE_WS_METHODS.launchChrome,
    }),
    stopChrome: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:o8-computer-use:stop-chrome",
      tag: O8_COMPUTER_USE_WS_METHODS.stopChrome,
    }),
  };
}
