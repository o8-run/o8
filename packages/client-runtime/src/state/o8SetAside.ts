import type { EnvironmentId, ThreadId } from "@oper8/contracts/baseSchemas";
import { O8_SET_ASIDE_WS_METHODS } from "@oper8/contracts/o8SetAside";
import type * as Atom from "effect/reactivity/Atom";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import type { ThreadPendingUserInput } from "./threadRequests.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

/** The first words of a question, for the one line that stands in for its card. */
export const setAsideLine = ({ questions }: ThreadPendingUserInput): string =>
  questions[0]?.question.split("\n").find((line) => line.trim() !== "") ?? "";

/** Well inside the shortest wait the server allows before it sets a question aside. */
const STILL_HERE_EVERY_MS = 8_000;

export interface StillHereTarget {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}

/** Tells the server the owner is busy with a chat's question, at most once every few seconds. */
export function makeStillHere(
  send: (target: StillHereTarget) => void,
  now: () => number = Date.now,
) {
  let last: { readonly target: StillHereTarget; readonly at: number } | null = null;
  return (target: StillHereTarget): void => {
    const at = now();
    if (
      last !== null &&
      last.target.threadId === target.threadId &&
      last.target.environmentId === target.environmentId &&
      at - last.at < STILL_HERE_EVERY_MS
    ) {
      return;
    }
    last = { target, at };
    send(target);
  };
}

/** Whether questions nobody answers are set aside, per environment, and the owner's sign of life. */
export function createO8SetAsideAtoms<R, E>(runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>) {
  return {
    live: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:o8-set-aside:live",
      tag: O8_SET_ASIDE_WS_METHODS.subscribe,
    }),
    setOn: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:o8-set-aside:set-on",
      tag: O8_SET_ASIDE_WS_METHODS.setOn,
    }),
    stillHere: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:o8-set-aside:still-here",
      tag: O8_SET_ASIDE_WS_METHODS.stillHere,
    }),
  };
}
