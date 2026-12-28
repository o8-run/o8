import { O8_NOTES_WS_METHODS } from "@oper8/contracts/o8Notes";
import type * as Atom from "effect/reactivity/Atom";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { createEnvironmentRpcCommand } from "./runtime.ts";

export function createO8NotesAtoms<R, E>(runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>) {
  return {
    saveMedia: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:o8-notes:save-media",
      tag: O8_NOTES_WS_METHODS.saveMedia,
    }),
  };
}
