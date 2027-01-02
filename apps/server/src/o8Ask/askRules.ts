import {
  O8_ASK_RECENT_MS,
  type O8Ask,
  type O8AskAction,
  type O8AskReach,
  type O8AskState,
} from "@oper8/contracts/o8Ask";
import type { OrchestrationV2RuntimeRequest } from "@oper8/contracts/orchestrationV2";

/** Where the asks are kept, in the state folder. */
export const ASKS_FILE = "o8-asks.json";

/** The two answers on every card. Clients send the label back, so these words are the protocol. */
export const ALLOW = "Allow this once";
export const NOT_NOW = "Not now";

/** Every id of an ask's question starts with this, which is how a request is known to be one. */
export const ASK_REQUEST_PREFIX = "runtime-request:o8-ask:";

export const isAskRequest = (requestId: string): boolean =>
  requestId.startsWith(ASK_REQUEST_PREFIX);

const KEPT = 300;

export const REACH_LABEL: Record<O8AskReach, string> = {
  here: "Stays on this computer",
  outside: "Leaves this computer",
  access: "Lets someone in",
  spend: "Costs money",
};

const CLOSED_FOR_GOOD: ReadonlySet<O8Ask["status"]> = new Set([
  "refused",
  "done",
  "failed",
  "undone",
  "closed",
]);

/** Someone else's words in Markdown, with every character that could mean something taken literally. */
const quoted = (text: string): string =>
  text
    .replace(/[!-/:-@[-`{-~]/g, "\\$&")
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n");

/** The card in words, for a client that shows an ask as an ordinary question. */
export const askText = (action: O8AskAction): string =>
  [
    `**${action.title}**`,
    action.does,
    [
      `- **Seen by:** ${action.seenBy}`,
      `- **Undo:** ${action.undo.possible ? "Yes." : "No."} ${action.undo.how}`,
      ...(action.notChecked === null ? [] : [`- **Not checked:** ${action.notChecked}`]),
    ].join("\n"),
    ...(action.replyTo === undefined
      ? []
      : [
          quoted(`${action.replyTo.who}:\n${action.replyTo.text}`),
          ...(action.replyTo.link === undefined ? [] : [`<${action.replyTo.link}>`]),
        ]),
  ].join("\n\n");

/** What an answer's message repeats of its question: of an ask only the title, since its card is kept. */
export const answeredText = (requestId: string, question: string): string =>
  isAskRequest(requestId) ? `${question.split("\n", 1)[0]}\n` : question;

/** What an answered or dismissed question means for its ask; null while it still waits. */
export const answerOf = (
  request: Pick<OrchestrationV2RuntimeRequest, "status" | "decision" | "answers">,
): Pick<O8Ask, "status" | "reply"> | null => {
  if (request.status === "pending") return null;
  const answer = Object.values(request.answers ?? {})[0];
  if (request.status !== "resolved" || request.decision === "cancel" || answer === undefined) {
    return { status: "closed", reply: null };
  }
  const words = (Array.isArray(answer) ? answer : [answer])
    .filter((word): word is string => typeof word === "string")
    .join("\n")
    .trim();
  if (words === ALLOW) return { status: "allowed", reply: null };
  if (words === NOT_NOW) return { status: "refused", reply: null };
  return { status: "replied", reply: words };
};

/** What an action is about, however its title puts it: its pull request, or else the title. */
const subjectOf = ({ title }: O8AskAction) => /#\d+/.exec(title)?.[0] ?? title.toLowerCase();

/**
 * Whether an action goes ahead without a card, when the person only wants to be asked about what
 * can't be undone. Money and access always ask. So does a merge or push where the merge lock holds,
 * and one that went ahead and is asked for again: something held it, so the person decides.
 */
export const needsNoCard = (
  action: O8AskAction,
  input: { readonly locked: boolean; readonly own: ReadonlyArray<O8Ask> },
): boolean =>
  action.undo.possible &&
  (action.reach === "here" || action.reach === "outside") &&
  !(input.locked && /\b(merg|push)/i.test(action.title)) &&
  !input.own.some(
    (ask) =>
      ask.withoutCard === true &&
      subjectOf(ask.action) === subjectOf(action) &&
      ask.status !== "done" &&
      ask.status !== "undone",
  );

export const updateAsk = (state: O8AskState, id: string, change: Partial<O8Ask>): O8AskState => ({
  ...state,
  asks: state.asks.map((ask) => (ask.id === id ? { ...ask, ...change } : ask)),
});

/** Only a card that waits shows what it answers, and every change sends the whole list again. */
const withoutReplyTo = (ask: O8Ask): O8Ask => {
  if (ask.status === "waiting" || ask.action.replyTo === undefined) return ask;
  const { replyTo: _, ...action } = ask.action;
  return { ...ask, action };
};

/** The state as a client gets it. The switch is always there, so a client knows this server has it. */
export const shownAsks = (state: O8AskState, recent: boolean, nowMs: number): O8AskState => ({
  onlyFinal: state.onlyFinal === true,
  asks: (recent
    ? state.asks.filter(
        (ask) =>
          ask.withoutCard === true &&
          nowMs - Date.parse(ask.endedAt ?? ask.askedAt) < O8_ASK_RECENT_MS,
      )
    : state.asks
  ).map(withoutReplyTo),
});

/** Drops the oldest finished asks. One that still waits for something is never dropped. */
export const trimAsks = (asks: ReadonlyArray<O8Ask>): ReadonlyArray<O8Ask> => {
  let over = asks.length - KEPT;
  return over <= 0 ? asks : asks.filter((ask) => !(CLOSED_FOR_GOOD.has(ask.status) && over-- > 0));
};

/**
 * Sent with every message while the person wants few cards. Without it an agent still stops at the
 * end of a step to offer the next one, and a typed yes is one more thing to tap.
 */
export const KEEP_GOING_TEXT = `<o8_keep_going>
The user switched on "Only ask when it can't be undone". They want to come back to finished work, not to an offer that waited for a yes.
- A next step that belongs to what they asked for and can be undone: do it now, in this turn. Then say what you did and how to undo it. Don't end with "want me to" or "say go".
- Calling something broken is asking for the fix, also where the same mistake sits in other places.
- Stop only for what can't be undone, money, access, messages and anything public (\`o8_ask\`), or for a choice that is theirs because it changes the result. Do the rest first, then ask once.
- A step you would advise against: leave it and say why, even when \`o8_ask\` allows it.
- Stay inside what they asked for: other problems and new ideas get one line. A question, a plan or a review gets an answer, and nothing is changed.
- The rules they wrote down still hold. When nothing is left for them to do, end on the result.
</o8_keep_going>`;
