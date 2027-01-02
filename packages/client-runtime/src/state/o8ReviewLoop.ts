import { O8_REVIEW_LOOP_WS_METHODS } from "@oper8/contracts/o8ReviewLoop";
import type * as Atom from "effect/reactivity/Atom";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

/** oper8's review loop: its live state per environment, and the owner's actions on it. */
export function createO8ReviewLoopAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    live: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:o8-review-loop:live",
      tag: O8_REVIEW_LOOP_WS_METHODS.subscribe,
    }),
    setProject: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:o8-review-loop:set-project",
      tag: O8_REVIEW_LOOP_WS_METHODS.setProject,
    }),
    review: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:o8-review-loop:review",
      tag: O8_REVIEW_LOOP_WS_METHODS.review,
    }),
    approve: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:o8-review-loop:approve",
      tag: O8_REVIEW_LOOP_WS_METHODS.approve,
    }),
    sendBack: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:o8-review-loop:send-back",
      tag: O8_REVIEW_LOOP_WS_METHODS.sendBack,
    }),
    putAway: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:o8-review-loop:put-away",
      tag: O8_REVIEW_LOOP_WS_METHODS.putAway,
    }),
    leaveQueue: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:o8-review-loop:leave-queue",
      tag: O8_REVIEW_LOOP_WS_METHODS.leaveQueue,
    }),
    answerRule: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:o8-review-loop:answer-rule",
      tag: O8_REVIEW_LOOP_WS_METHODS.answerRule,
    }),
  };
}
