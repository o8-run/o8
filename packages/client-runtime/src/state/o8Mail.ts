import { O8_MAIL_WS_METHODS } from "@oper8/contracts/o8Mail";
import type * as Atom from "effect/reactivity/Atom";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

/** Mail that waits for the owner: live per environment, and what they do about one message. */
export function createO8MailAtoms<R, E>(runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>) {
  return {
    live: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:o8-mail:live",
      tag: O8_MAIL_WS_METHODS.subscribe,
    }),
    setAccount: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:o8-mail:set-account",
      tag: O8_MAIL_WS_METHODS.setAccount,
    }),
    addAccount: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:o8-mail:add-account",
      tag: O8_MAIL_WS_METHODS.addAccount,
    }),
    answer: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:o8-mail:answer",
      tag: O8_MAIL_WS_METHODS.answer,
    }),
    draft: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:o8-mail:draft",
      tag: O8_MAIL_WS_METHODS.draft,
    }),
    saveDraft: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:o8-mail:save-draft",
      tag: O8_MAIL_WS_METHODS.saveDraft,
    }),
  };
}
