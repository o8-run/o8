import { O8_JOB_LINE_WS_METHODS } from "@oper8/contracts/o8JobLine";
import type * as Atom from "effect/reactivity/Atom";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

/** The first line of what a job asks, without the marks of a heading. */
export const o8JobTitle = (task: string) =>
  (task.trim().split("\n", 1)[0] ?? "").replace(/^#+\s*/, "").trim() || task.trim();

/** oper8's lines of jobs: their live state per environment, and the owner's changes to them. */
export function createO8JobLineAtoms<R, E>(runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>) {
  return {
    live: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:o8-job-line:live",
      tag: O8_JOB_LINE_WS_METHODS.subscribe,
    }),
    add: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:o8-job-line:add",
      tag: O8_JOB_LINE_WS_METHODS.add,
    }),
    change: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:o8-job-line:change",
      tag: O8_JOB_LINE_WS_METHODS.change,
    }),
    remove: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:o8-job-line:remove",
      tag: O8_JOB_LINE_WS_METHODS.remove,
    }),
    steer: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:o8-job-line:steer",
      tag: O8_JOB_LINE_WS_METHODS.steer,
    }),
  };
}
