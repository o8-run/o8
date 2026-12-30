import { O8_BOTS_WS_METHODS } from "@oper8/contracts/o8Bots";
import type * as Atom from "effect/reactivity/Atom";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

/** Local bots: live state per environment and CRUD / memory / @mention commands. */
export function createO8BotsAtoms<R, E>(runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>) {
  return {
    live: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:o8-bots:live",
      tag: O8_BOTS_WS_METHODS.subscribe,
    }),
    create: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:o8-bots:create",
      tag: O8_BOTS_WS_METHODS.create,
    }),
    update: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:o8-bots:update",
      tag: O8_BOTS_WS_METHODS.update,
    }),
    remove: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:o8-bots:delete",
      tag: O8_BOTS_WS_METHODS.delete,
    }),
    upsertMemory: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:o8-bots:upsert-memory",
      tag: O8_BOTS_WS_METHODS.upsertMemory,
    }),
    deleteMemory: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:o8-bots:delete-memory",
      tag: O8_BOTS_WS_METHODS.deleteMemory,
    }),
    mention: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:o8-bots:mention",
      tag: O8_BOTS_WS_METHODS.mention,
    }),
    ask: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:o8-bots:ask",
      tag: O8_BOTS_WS_METHODS.ask,
    }),
  };
}
