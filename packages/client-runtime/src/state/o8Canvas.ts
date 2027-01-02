import { O8_CANVAS_WS_METHODS } from "@oper8/contracts/o8Canvas";
import type * as Atom from "effect/reactivity/Atom";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

/** What agents ask of the canvas in this window, one request at a time, and the window's answers. */
export function createO8CanvasAtoms<R, E>(runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>) {
  return {
    requests: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:o8-canvas:requests",
      tag: O8_CANVAS_WS_METHODS.subscribe,
      // A window that left the canvas must stop being asked at once.
      idleTtlMs: 0,
    }),
    focus: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:o8-canvas:focus",
      tag: O8_CANVAS_WS_METHODS.focus,
    }),
    respond: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:o8-canvas:respond",
      tag: O8_CANVAS_WS_METHODS.respond,
    }),
  };
}
