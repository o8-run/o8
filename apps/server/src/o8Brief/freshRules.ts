import { IsoDateTime, MessageId, ThreadId } from "@oper8/contracts/baseSchemas";
import * as Schema from "effect/Schema";

/** What the person says with one tap on the offer; the instructions travel beside it. */
export const FRESH_MESSAGE = "Carry on in a fresh chat.";

/**
 * A long chat is fine as long as its summaries stay short. One that summarizes itself ten times a
 * day and still starts from this much every time spends most of its usage on reading itself again.
 * Of 1,269 chats, two months of them, this was true of one.
 */
const SUMMARIES = 10;
const WITHIN_MS = 24 * 60 * 60_000;
const NEWEST = 5;
const STILL_HOLDS_TOKENS = 50_000;

export const QUIET_MS = 7 * 24 * 60 * 60_000;

export interface Summary {
  readonly at: string;
  /** What the chat still held once it was summarized. */
  readonly after: number | null;
}

/** How many of a chat's newest summaries the rule needs. */
export const SUMMARIES_READ = SUMMARIES;

/** Whether a chat wastes its usage. `newestFirst` holds its newest summaries, up to the ones read. */
export const isFull = (newestFirst: ReadonlyArray<Summary>, now: number): boolean => {
  const oldest = newestFirst[SUMMARIES - 1];
  if (oldest === undefined || now - Date.parse(oldest.at) > WITHIN_MS) return false;
  const held = newestFirst.slice(0, NEWEST).map(({ after }) => after ?? 0);
  return (
    held.toSorted((left, right) => left - right)[Math.floor(NEWEST / 2)]! >= STILL_HOLDS_TOKENS
  );
};

/** What the person answered to the offer in one chat. */
export const FreshAnswer = Schema.Struct({
  threadId: ThreadId,
  /** Not offered again before this. */
  quietUntil: IsoDateTime,
  /** The message that asked the agent to hand over, or null after a not now. */
  messageId: Schema.NullOr(MessageId),
});
export type FreshAnswer = typeof FreshAnswer.Type;

const ANSWERS_KEPT = 200;

export const withAnswer = (
  answers: ReadonlyArray<FreshAnswer>,
  answer: FreshAnswer,
): ReadonlyArray<FreshAnswer> =>
  [...answers.filter(({ threadId }) => threadId !== answer.threadId), answer].slice(-ANSWERS_KEPT);

/** Rides on `FRESH_MESSAGE`. The carry-on itself refuses until these hold. */
export const FRESH_INSTRUCTIONS = `<o8_fresh_chat>
The user wants this work to go on in a fresh chat, because this one spends most of its usage on reading itself again. Start nothing new. In this order:

1. Finish or stop what you still run in the background, helpers too. If something must keep running, write down how to start it again.
2. Take back your own open yes-cards with \`o8_ask_report\` (withdrawn) and put each under \`left\`, so the fresh chat asks again.
3. Write the brief with \`o8_brief\` from what you check now, not from memory: what the user asked for and has not got yet, in their words; every rule, yes and no that still counts; work that is not committed; the ids, paths and numbers the next one needs.
4. Call \`o8_brief_carry_on\` and end your turn with one line that says it moved.

Waiting messages, schedules, held jobs, linked pull requests and issues move along by themselves. If a step can't be done, say in one line which and why, and stop.
</o8_fresh_chat>`;
