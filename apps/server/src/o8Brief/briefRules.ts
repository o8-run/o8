import { IsoDateTime, type RunId, ThreadId } from "@oper8/contracts/baseSchemas";
import { O8Brief, type O8BriefPage, type O8BriefStep } from "@oper8/contracts/o8Brief";
import type { O8NextSteps } from "@oper8/contracts/o8StartPage";
import * as Schema from "effect/Schema";

import { plain } from "../o8StartPage/firstWords.ts";
import { FreshAnswer } from "./freshRules.ts";

/** Where the briefs are kept, in the state folder. */
export const BRIEFS_FILE = "o8-briefs.json";

/** The message a fresh chat starts with; the page itself travels beside it. */
export const CARRY_ON_MESSAGE = "Carry on from the brief.";
export const WRITE_MESSAGE = "Write this chat's brief.";
export const UPDATE_MESSAGE = "Bring this chat's brief up to date.";

/** What was said last in the chat before, word for word: a page alone can miss a request. */
const LastWords = Schema.Struct({
  asked: Schema.Array(Schema.String),
  reply: Schema.NullOr(Schema.String),
});
export type LastWords = typeof LastWords.Type;

/**
 * What the chat's agent has not been told yet: the whole page, in a chat that carries on from
 * another, or that the person changed the rules. It rides on the next message, and on a retry of it.
 */
const Untold = Schema.Struct({
  what: Schema.Literals(["page", "rules"]),
  runId: Schema.NullOr(Schema.String),
  lastWords: Schema.optionalKey(LastWords),
});

export const SavedBrief = Schema.Struct({
  ...O8Brief.fields,
  untold: Schema.NullOr(Untold),
  /** The run its agent wrote it in, so a hand-over never rests on an older page. */
  writtenIn: Schema.optionalKey(Schema.NullOr(Schema.String)),
  /** When the work went on in `carriedTo`. */
  carriedAt: Schema.optionalKey(IsoDateTime),
});
export type SavedBrief = typeof SavedBrief.Type;

export const BriefState = Schema.Struct({
  briefs: Schema.Array(SavedBrief),
  /** What the person answered when a full chat offered them a fresh one. */
  fresh: Schema.optionalKey(Schema.Array(FreshAnswer)),
});
export type BriefState = typeof BriefState.Type;

const KEPT = 400;
const STRUCK_KEPT = 12;

/** The same rule said again, whatever its capitals, spaces or final full stop. */
const sameWords = (text: string) =>
  text
    .toLowerCase()
    .replace(/\s+/gu, " ")
    .replace(/[.!]+$/u, "");

export const briefOf = (state: BriefState, threadId: ThreadId): SavedBrief | null =>
  state.briefs.find((brief) => brief.threadId === threadId) ?? null;

export const toClient = ({
  untold: _untold,
  writtenIn: _writtenIn,
  carriedAt: _carriedAt,
  ...brief
}: SavedBrief): O8Brief => brief;

/** The chats that carried this one's work on, the next one first. */
export const laterChats = (
  state: BriefState,
  threadId: ThreadId,
): ReadonlyArray<{ readonly threadId: ThreadId; readonly since: string }> => {
  const later: Array<{ readonly threadId: ThreadId; readonly since: string }> = [];
  const seen = new Set([threadId]);
  for (let brief = briefOf(state, threadId); brief !== null;) {
    const { carriedTo, carriedAt } = brief;
    // A page carried on before this was kept says nothing about where its messages belong.
    if (carriedTo === null || carriedAt === undefined || seen.has(carriedTo)) break;
    later.push({ threadId: carriedTo, since: carriedAt });
    seen.add(carriedTo);
    brief = briefOf(state, carriedTo);
  }
  return later;
};

const STEPS_SHOWN = 50;

/** What comes next in every chat whose brief still has something left, the newest brief first. */
export const nextStepsOf = (state: BriefState): O8NextSteps => ({
  steps: state.briefs
    .flatMap(({ threadId, left, updatedAt, carriedTo }) => {
      const step =
        left.find((one) => one.state === "now") ?? left.find((one) => one.state === "next");
      // A chat that went on elsewhere has its steps there.
      return step === undefined || carriedTo !== null
        ? []
        : [{ threadId, text: plain(step.text), at: updatedAt }];
    })
    .toSorted((left, right) => right.at.localeCompare(left.at))
    .slice(0, STEPS_SHOWN),
});

/** Puts one brief in, newest last, and lets go of the oldest past the cap. */
export const withBrief = (state: BriefState, brief: SavedBrief): BriefState => ({
  ...state,
  briefs: [...state.briefs.filter(({ threadId }) => threadId !== brief.threadId), brief].slice(
    -KEPT,
  ),
});

export const withoutBrief = (state: BriefState, threadId: ThreadId): BriefState =>
  briefOf(state, threadId) === null
    ? state
    : { ...state, briefs: state.briefs.filter((brief) => brief.threadId !== threadId) };

/**
 * The page as the agent wrote it, with what the person did to it kept: a struck rule stays struck
 * when the agent writes it down again, and stays on the page when the agent leaves it out.
 */
export const writePage = (input: {
  readonly before: SavedBrief | null;
  readonly threadId: ThreadId;
  readonly page: O8BriefPage;
  readonly at: string;
  readonly runId: RunId | null;
}): SavedBrief => {
  const { before, page, at } = input;
  const known = new Map((before?.rules ?? []).map((rule) => [sameWords(rule.text), rule]));
  const written = new Map(
    page.rules.map((text) => [
      sameWords(text),
      known.get(sameWords(text)) ?? { text, since: at, struckAt: null },
    ]),
  );
  const struckAndLeftOut = [...known]
    .filter(([words, rule]) => rule.struckAt !== null && !written.has(words))
    .map(([, rule]) => rule)
    .slice(-STRUCK_KEPT);
  return {
    threadId: input.threadId,
    goal: page.goal,
    now: page.now,
    rules: [...written.values(), ...struckAndLeftOut],
    left: page.left,
    proof: page.proof,
    updatedAt: at,
    carriedFrom: before?.carriedFrom ?? null,
    carriedTo: before?.carriedTo ?? null,
    untold: before?.untold ?? null,
    writtenIn: input.runId,
    ...(before?.carriedAt === undefined ? {} : { carriedAt: before.carriedAt }),
  };
};

export const strikeRule = (
  brief: SavedBrief,
  input: { readonly rule: string; readonly struck: boolean; readonly at: string },
): SavedBrief | null => {
  const rule = brief.rules.find(({ text }) => text === input.rule);
  if (rule === undefined) return null;
  if ((rule.struckAt !== null) === input.struck) return brief;
  return {
    ...brief,
    rules: brief.rules.map((one) =>
      one === rule ? { ...one, struckAt: input.struck ? input.at : null } : one,
    ),
    // A page still to be told carries the rules with it.
    untold:
      brief.untold?.what === "page" && brief.untold.runId === null
        ? brief.untold
        : { what: "rules", runId: null },
  };
};

/** The page a fresh chat starts with. What the person struck stays behind. */
export const carriedPage = (
  { carriedAt: _carriedAt, ...brief }: SavedBrief,
  threadId: ThreadId,
  lastWords: LastWords,
): SavedBrief => ({
  ...brief,
  threadId,
  rules: brief.rules.filter(({ struckAt }) => struckAt === null),
  carriedFrom: brief.threadId,
  carriedTo: null,
  writtenIn: null,
  untold: { what: "page", runId: null, lastWords },
});

const STEP: Record<O8BriefStep["state"], string> = {
  done: "[done]",
  now: "[now]",
  next: "[next]",
};

/** Text that cannot end the block it rides in, whatever the agent read before it wrote this. */
const inBlock = (text: string) => text.replaceAll(/<(?=\/?o8_)/giu, "‹");
const inPage = (text: string) => inBlock(text.replaceAll(/\s*[\r\n]+\s*/gu, " "));

const ASKED_SHOWN = 1_500;
const REPLY_SHOWN = 3_000;
const cut = (text: string, max: number) =>
  inBlock(text.length <= max ? text : `${text.slice(0, max)}… (cut)`);

const lastWordsText = ({ asked, reply }: LastWords): ReadonlyArray<string> => [
  ...(asked.length === 0
    ? []
    : [
        `The user's last messages in the earlier chat, oldest first, word for word. The page says what became of them:\n\n${asked.map((text) => `"""\n${cut(text, ASKED_SHOWN)}\n"""`).join("\n\n")}`,
      ]),
  ...(reply === null
    ? []
    : [
        `The last answer the user got there, which their next message may be about:\n\n"""\n${cut(reply, REPLY_SHOWN)}\n"""`,
      ]),
];

const section = (title: string, lines: ReadonlyArray<string>) =>
  lines.length === 0 ? [] : [`${title}\n${lines.map((text) => `- ${inPage(text)}`).join("\n")}`];

const inForce = (brief: Pick<O8Brief, "rules">) =>
  brief.rules.filter(({ struckAt }) => struckAt === null).map(({ text }) => text);
const struck = (brief: Pick<O8Brief, "rules">) =>
  brief.rules.filter(({ struckAt }) => struckAt !== null).map(({ text }) => text);

/** The page in words, as an agent reads it. */
export const pageText = (brief: O8Brief): string =>
  [
    `Goal: ${inPage(brief.goal)}`,
    ...section(`True when written (${brief.updatedAt}):`, brief.now),
    ...section("Rules the user set. Follow them:", inForce(brief)),
    ...section("Struck by the user. Don't follow these any more:", struck(brief)),
    ...section(
      "Left:",
      brief.left.map(({ text, state }) => `${STEP[state]} ${text}`),
    ),
    ...section("Proof so far:", brief.proof),
  ].join("\n\n");

/** What rides on this run's message, or null when the agent already knows it all. */
export const untoldText = (brief: SavedBrief, runId: RunId): string | null => {
  const { untold } = brief;
  if (untold === null || (untold.runId !== null && untold.runId !== runId)) return null;
  if (untold.what === "rules") {
    return `<o8_brief_rules>
The user changed the rules on this chat's brief.

${[
  ...section("In force:", inForce(brief)),
  ...section("Struck. Don't follow these any more:", struck(brief)),
].join("\n\n")}
</o8_brief_rules>`;
  }
  return `<o8_brief>
This chat carries on from an earlier one. This page is the whole hand-over: don't read the earlier chat to get started.

${[pageText(brief), ...(untold.lastWords === undefined ? [] : lastWordsText(untold.lastWords))].join("\n\n")}

Go on with what is left. If all of it waits for the user, say in one line what you need from them and stop. Check a fact that may have changed before you lean on it. If a detail is missing, look for it in the earlier chat (${brief.carriedFrom}) with \`oper8_thread_search\` or \`oper8_thread_read\` before you ask the user. Keep the page current with \`o8_brief\`.
</o8_brief>`;
};
