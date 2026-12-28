import { O8_REPLY_STYLE_WS_METHODS } from "@oper8/contracts/o8ReplyStyle";
import type * as Atom from "effect/reactivity/Atom";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

/** The owner's reply style switch: live per environment, plus the command that sets it. */
export function createO8ReplyStyleAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    live: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:o8-reply-style:live",
      tag: O8_REPLY_STYLE_WS_METHODS.subscribe,
    }),
    update: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:o8-reply-style:update",
      tag: O8_REPLY_STYLE_WS_METHODS.update,
    }),
  };
}
