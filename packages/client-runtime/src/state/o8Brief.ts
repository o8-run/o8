import { O8_BRIEF_WS_METHODS, type O8Brief } from "@oper8/contracts/o8Brief";
import type * as Atom from "effect/reactivity/Atom";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { type EnvironmentThreadShell, threadRuntimeCanArchive } from "./models.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

/** What a chat and its page are at; kept from the moment the person asks for a new page. */
export const o8BriefMoment = (
  brief: O8Brief | null | undefined,
  shell: EnvironmentThreadShell | null,
) => ({
  writtenAt: brief?.updatedAt ?? null,
  runEndedAt: shell?.latestRun?.completedAt ?? null,
  working: shell !== null && !threadRuntimeCanArchive(shell.runtime),
});
export type O8BriefMoment = ReturnType<typeof o8BriefMoment>;

/** Whether the page asked for is still coming. An agent that stops without writing it ends that. */
export const o8BriefIsComing = (asked: O8BriefMoment | null, now: O8BriefMoment) =>
  asked !== null &&
  asked.writtenAt === now.writtenAt &&
  (now.working || now.runEndedAt === null || now.runEndedAt === asked.runEndedAt);

/** A chat's one-page brief, and what the person can do with it. */
export function createO8BriefAtoms<R, E>(runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>) {
  return {
    live: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:o8-brief:live",
      tag: O8_BRIEF_WS_METHODS.subscribe,
    }),
    strike: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:o8-brief:strike",
      tag: O8_BRIEF_WS_METHODS.strike,
    }),
    request: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:o8-brief:request",
      tag: O8_BRIEF_WS_METHODS.request,
    }),
    carryOn: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:o8-brief:carry-on",
      tag: O8_BRIEF_WS_METHODS.carryOn,
    }),
    fresh: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:o8-brief:fresh",
      tag: O8_BRIEF_WS_METHODS.fresh,
    }),
    notNow: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:o8-brief:not-now",
      tag: O8_BRIEF_WS_METHODS.notNow,
    }),
  };
}
