import { O8_TERMINAL_WS_METHODS } from "@oper8/contracts/o8Terminal";
import type * as Atom from "effect/reactivity/Atom";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { createEnvironmentRpcCommand } from "./runtime.ts";

export function createO8TerminalAtoms<R, E>(runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>) {
  return {
    locate: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:o8-terminal:locate",
      tag: O8_TERMINAL_WS_METHODS.locate,
    }),
  };
}
