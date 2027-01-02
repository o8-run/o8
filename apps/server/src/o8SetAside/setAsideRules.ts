import type {
  OrchestrationV2RuntimeRequest,
  OrchestrationV2TurnItem,
  OrchestrationV2UserInputQuestion,
} from "@oper8/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";

/** How long a question waits for the owner before the messages behind it go on. */
const GRACE_MS = 2 * 60 * 1000;
/** In a turn that already had one set aside, nobody is there, so the next one waits less. */
const AWAY_GRACE_MS = 20 * 1000;
/** An agent that keeps asking after this many is stopped, so the messages behind it get their turn. */
export const MAX_SET_ASIDE_IN_RUN = 6;

const AWAY = "The user is away and has more messages waiting in this chat, so";
const LEAVE_IT =
  "Leave the part that depends on it: do not guess, do not ask again and do not work around it. Finish what does not depend on it, then end your turn with one short line on what is left.";

export const QUESTION_SET_ASIDE_TEXT = `${AWAY} this question is set aside. They have not answered it. It stays in the chat for them, and their answer reaches you later as a message. ${LEAVE_IT}`;

export const PERMISSION_SET_ASIDE_TEXT = `${AWAY} this request for permission is set aside. The answer for now is not now: it did not run and you may not do it another way. They decide when they are back, and you hear about it in a message. ${LEAVE_IT}`;

const TRY_AGAIN = "Try again";
const PERMISSION_QUESTION_ID = "set-aside-permission";
const MAX_SHOWN_PROMPT = 2_000;
const MAX_JOB_EXCERPT = 240;

const cut = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;

/** A code block that no run of backticks inside can close. */
const codeBlock = (text: string) => {
  const longest = Math.max(2, ...(text.match(/`+/g) ?? []).map((ticks) => ticks.length));
  const fence = "`".repeat(longest + 1);
  return `${fence}\n${text}\n${fence}`;
};

/** What stays in the chat of a permission nobody answered: never a yes, only whether to ask again. */
export const permissionQuestion = (
  item: Extract<OrchestrationV2TurnItem, { type: "approval_request" }>,
): OrchestrationV2UserInputQuestion => ({
  id: PERMISSION_QUESTION_ID,
  header: "Permission",
  question: [
    "The agent needed your permission for this and left it out:",
    codeBlock(cut(item.prompt?.trim() || item.requestKind, MAX_SHOWN_PROMPT)),
  ].join("\n\n"),
  options: [
    { label: TRY_AGAIN, description: "It asks for your permission again before it does this." },
  ],
});

/** Whether two sets of questions ask the same, so one card is enough. */
export const asksTheSame = (
  left: ReadonlyArray<OrchestrationV2UserInputQuestion>,
  right: ReadonlyArray<OrchestrationV2UserInputQuestion>,
): boolean =>
  left.length === right.length &&
  left.every(({ question }, index) => question.trim() === right[index]?.question.trim());

/** The answer to a set-aside question, with enough around it to pick the job up again. */
export const setAsideAnswerText = (input: {
  readonly replies: ReadonlyArray<string>;
  readonly questions: ReadonlyArray<OrchestrationV2UserInputQuestion>;
  readonly job: string | undefined;
}): string => {
  const job = cut(input.job?.replaceAll(/\s+/g, " ").trim() ?? "", MAX_JOB_EXCERPT);
  const permission = input.questions.some(({ id }) => id === PERMISSION_QUESTION_ID);
  return [
    ...input.replies,
    [
      job === ""
        ? "You asked this while I was away."
        : `You asked this while I was away, during: “${job}”`,
      permission
        ? "Pick that part up now if my answer says so. This is not the permission itself, so ask for it when you get there."
        : "Pick that part up now with my answer.",
    ].join("\n"),
  ].join("\n\n");
};

/** When a waiting request may be set aside, in epoch milliseconds. */
export const setAsideDueAt = (input: {
  readonly request: Pick<OrchestrationV2RuntimeRequest, "createdAt">;
  /** When the first message behind it joined the line. */
  readonly lineSinceMs: number;
  /** When the owner last used the card, on any of their devices. */
  readonly touchedMs: number | undefined;
  readonly setAsideInRun: number;
}): number => {
  const askedMs = DateTime.toEpochMillis(input.request.createdAt);
  const away = input.setAsideInRun > 0 && (input.touchedMs ?? 0) < askedMs;
  return away
    ? askedMs + AWAY_GRACE_MS
    : Math.max(askedMs, input.lineSinceMs, input.touchedMs ?? 0) + GRACE_MS;
};
