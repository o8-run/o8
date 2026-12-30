import type { OrchestrationV2ConversationMessage } from "@oper8/contracts/orchestrationV2";
import type { ThreadId } from "@oper8/contracts/baseSchemas";
import { subagentThreadTitle } from "@oper8/provider-core/server/subagentProjection";
import { SLASH_COMMAND_PATTERN } from "@oper8/shared/model";
import { scrubSecrets } from "@oper8/shared/telemetryScrub";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import type * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import { personSaid } from "./personSaid.ts";

/** Idea by @NotRyanB: a paraphrased brief loses what the person said, so their words go along. */
const HEADING = "**In the person's own words** (added by the app, not by the agent above)";
/**
 * Measured on Haiku with "send a sub agent to …, then delete it": without the past tense before the
 * words and the last line after them, the helper starts a helper of its own or does the rest too.
 */
const wordsSection = (heading: string, from: string, task: string, words: ReadonlyArray<string>) =>
  [
    `${heading}\nWhat they wrote to ${from}, oldest first. That agent has already acted on it by giving you ${task}, so it is not addressed to you: read it only to see what they want the result to be.`,
    ...words.map((text) => text.trim().replace(/^/gmu, "> ").replaceAll(/^> $/gmu, ">")),
    `**End of their words.** You are the other agent, so don't start one: do ${task} yourself, then stop and report. What they want done with the result afterwards is that agent's job. Where the two disagree about the result, the person is right: follow them, and say so.`,
  ].join("\n\n");

const MESSAGE_LIMIT = 60;
/** A short "send an agent" points at the message before it, so look back until there is enough. */
const ENOUGH_CHARS = 600;
const MOST_MESSAGES = 3;
const MOST_CHARS_EACH = 3_000;
/** The longest prompt a new chat takes, here or on a linked machine. */
const MOST_CHARS_SENT = 120_000;

type Message = Pick<
  OrchestrationV2ConversationMessage,
  | "id"
  | "role"
  | "text"
  | "createdBy"
  | "creationSource"
  | "createdAt"
  | "attachments"
  | "scheduledTaskId"
>;

const plain = (text: string) =>
  text
    .toLowerCase()
    .replaceAll(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** The brief without the words that went along with it, and those words, oldest first. */
export const splitOwnWords = (
  text: string,
): { readonly brief: string; readonly words: ReadonlyArray<string> } => {
  const at = text.lastIndexOf(`\n\n${HEADING}\n`);
  if (at === -1) return { brief: text, words: [] };
  const words = text
    .slice(at)
    .split("\n\n")
    .filter((block) => block.startsWith("> "))
    .map((block) => block.replaceAll(/^> ?/gmu, ""));
  return { brief: text.slice(0, at), words };
};

/** Without a title of its own the app names a hand-off after its text, which now also holds the words. */
export const titleOfBrief = (brief: string): string =>
  subagentThreadTitle({ parentTitle: "", prompt: brief, ordinal: 1 });

const saidIn = (message: Message): string | null => {
  const text = scrubSecrets(personSaid(message) ?? "").trim();
  if (text === "" || text.startsWith("/compact")) return null;
  const kept =
    text.length > MOST_CHARS_EACH ? `${text.slice(0, MOST_CHARS_EACH)} [cut short here]` : text;
  const attached = message.attachments.length;
  return attached === 0 ? kept : `${kept}\n[sent with ${attached} attachments not shown here]`;
};

/** What the person last wrote in a chat, oldest first, as far back as it takes to follow it. */
export const ownWordsOf = (messages: ReadonlyArray<Message>): ReadonlyArray<string> => {
  const words: Array<string> = [];
  let chars = 0;
  const newestFirst = messages
    .filter(({ role }) => role === "user")
    .toSorted((left, right) => DateTime.Order(right.createdAt, left.createdAt));
  for (const message of newestFirst) {
    if (words.length >= MOST_MESSAGES || chars >= ENOUGH_CHARS) break;
    // What was said before a scheduled run was about something else.
    if (message.scheduledTaskId !== undefined) break;
    if (message.createdBy === "agent" && message.creationSource === "mcp") {
      // This chat was handed out itself: the person's words came with its brief.
      const handed = splitOwnWords(message.text).words;
      if (handed.length > 0) return [...handed, ...words].slice(-MOST_MESSAGES);
      continue;
    }
    if (message.createdBy !== "user") continue;
    const said = saidIn(message);
    if (said === null) continue;
    chars += said.length;
    words.unshift(said);
  }
  return words;
};

/** The brief with the person's words under it, leaving out what the brief already repeats. */
export const addOwnWords = (brief: string, words: ReadonlyArray<string>): string => {
  // Providers run a slash command only when it is the whole prompt.
  if (SLASH_COMMAND_PATTERN.test(brief.trimStart())) return brief;
  const said = plain(brief);
  const missing = words.filter((text) => !said.includes(plain(text)));
  if (missing.length === 0) return brief;
  const whole = `${brief}\n\n${wordsSection(HEADING, "the agent above", "the task at the top", missing)}`;
  return whole.length > MOST_CHARS_SENT ? brief : whole;
};

/** The part of the projection store and of the thread service that this needs. */
interface Threads<E> {
  readonly getThreadRecords: (
    threadId: ThreadId,
    fields: ReadonlyArray<"messages" | "runs">,
    filter: ProjectionStore.ProjectionRecordFilter,
  ) => Effect.Effect<ProjectionStore.ProjectionRecords<"messages" | "runs">, E>;
}

const wordsIn = Effect.fnUntraced(function* <E>(threads: Threads<E>, threadId: ThreadId) {
  const { messages, runs } = yield* threads.getThreadRecords(threadId, ["messages", "runs"], {
    messageRoles: ["user"],
    recentMessageLimit: MESSAGE_LIMIT,
    runStatuses: ["queued"],
  });
  // The agent that hands out the work has not read a queued message either.
  const queued = new Set(runs.filter(({ status }) => status === "queued").map(({ id }) => id));
  return ownWordsOf(messages.filter(({ runId }) => runId === null || !queued.has(runId)));
});

const orWithout =
  <A>(threadId: ThreadId, without: A) =>
  <E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.tapError((cause) =>
        Effect.logWarning("o8-own-words.read-failed", { threadId, cause }),
      ),
      Effect.orElseSucceed(() => without),
    );

/** A brief for another agent, with what the person wrote in the chat that hands it out. */
export const withOwnWords = <E>(threads: Threads<E>, threadId: ThreadId, brief: string) =>
  wordsIn(threads, threadId).pipe(
    Effect.map((words) => addOwnWords(brief, words)),
    orWithout(threadId, brief),
    Effect.withSpan("o8OwnWords.withOwnWords"),
  );

/** The same for a helper that a provider starts by itself, whose brief the app never sees. */
export const ownWordsForHelper = <E>(threads: Threads<E>, threadId: ThreadId) =>
  wordsIn(threads, threadId).pipe(
    Effect.map((words) =>
      words.length === 0
        ? null
        : wordsSection(
            "**In the person's own words** (added by the app, not by the agent that started you)",
            "the agent that started you",
            "your task",
            words,
          ),
    ),
    orWithout<string | null>(threadId, null),
    Effect.withSpan("o8OwnWords.ownWordsForHelper"),
  );
