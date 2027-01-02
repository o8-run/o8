import { O8_CODE_MAP_WS_METHODS } from "@oper8/contracts/o8CodeMap";
import type * as Atom from "effect/reactivity/Atom";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

/** One folder of a project's code map, and what the person can change on it. */
export function createO8CodeMapAtoms<R, E>(runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>) {
  return {
    live: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:o8-code-map:live",
      tag: O8_CODE_MAP_WS_METHODS.subscribe,
    }),
    chats: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:o8-code-map:chats",
      tag: O8_CODE_MAP_WS_METHODS.chats,
      staleTimeMs: 15_000,
    }),
    change: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:o8-code-map:change",
      tag: O8_CODE_MAP_WS_METHODS.change,
    }),
  };
}
