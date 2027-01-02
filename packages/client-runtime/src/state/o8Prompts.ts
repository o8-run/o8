import { O8_PROMPTS_WS_METHODS, type O8Prompt } from "@oper8/contracts/o8Prompts";
import { promptLine } from "@oper8/shared/o8/prompt-line";
import type * as Atom from "effect/reactivity/Atom";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { resolveUserMessagePresentation } from "../userMessage.ts";
import type { ThreadFeedMessage } from "../work-log/threadFeed.ts";
import { createEnvironmentRpcQueryAtomFamily } from "./runtime.ts";

/** Everything the person wrote in a chat, also what this device has not loaded. */
export function createO8PromptsAtoms<R, E>(runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>) {
  return {
    list: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:o8-prompts:list",
      tag: O8_PROMPTS_WS_METHODS.list,
      staleTimeMs: 10_000,
    }),
  };
}

/** The person's own messages in a timeline, without what agents and scheduled tasks sent. */
export const loadedO8Prompts = (
  entries: ReadonlyArray<
    { readonly type: string } | { readonly type: "message"; readonly message: ThreadFeedMessage }
  >,
): ReadonlyArray<O8Prompt> =>
  entries.flatMap((entry) => {
    if (!("message" in entry) || entry.message.role !== "user") return [];
    const { text, attribution } = resolveUserMessagePresentation(entry.message);
    return attribution === null ? [{ messageId: entry.message.id, line: promptLine(text) }] : [];
  });

/**
 * The server's list with what only this device has: history a fork inherits, or a message still on
 * its way. Those keep their place before the next message both know.
 */
export function mergeO8Prompts(
  loaded: ReadonlyArray<O8Prompt>,
  listed: ReadonlyArray<O8Prompt>,
): ReadonlyArray<O8Prompt> {
  const known = new Set(listed.map(({ messageId }) => messageId));
  const before = new Map<string, Array<O8Prompt>>();
  let waiting: Array<O8Prompt> = [];
  for (const prompt of loaded) {
    if (!known.has(prompt.messageId)) {
      waiting.push(prompt);
    } else if (waiting.length > 0) {
      before.set(prompt.messageId, waiting);
      waiting = [];
    }
  }
  return [
    ...listed.flatMap((prompt) => [...(before.get(prompt.messageId) ?? []), prompt]),
    ...waiting,
  ];
}
