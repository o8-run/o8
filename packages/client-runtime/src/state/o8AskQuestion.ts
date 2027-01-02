import type { O8AskAction } from "@oper8/contracts/o8Ask";

const ASK_REQUEST_PREFIX = "runtime-request:o8-ask:";
const ANSWER_MESSAGE_PREFIX = "async-answer:";

/** Whether a question carries an ask, which its id alone tells. */
export const isO8AskRequest = (requestId: string): boolean =>
  requestId.startsWith(ASK_REQUEST_PREFIX);

/** The ask's question that a message in the chat answers, or null for every other message. */
export const o8AskRequestAnsweredBy = (messageId: string): string | null => {
  const requestId = messageId.startsWith(ANSWER_MESSAGE_PREFIX)
    ? messageId.slice(ANSWER_MESSAGE_PREFIX.length)
    : "";
  return isO8AskRequest(requestId) ? requestId : null;
};

/** The one answer that lets the action go ahead, as the server writes it. */
export const O8_ASK_ALLOW = "Allow this once";

/** Whether a yes has to be held: what can't be undone, costs money or lets someone in. */
export const o8AskIsHeld = ({ undo, reach }: Pick<O8AskAction, "undo" | "reach">): boolean =>
  !undo.possible || reach === "spend" || reach === "access";

const EXCERPT_FROM = 420;
const EXCERPT_LENGTH = 300;

/** The start of a long text, cut between words, or null when it is short enough to show whole. */
export const o8AskExcerpt = (text: string): string | null => {
  if (text.length <= EXCERPT_FROM && text.split("\n").length <= 12) return null;
  const start = text.split("\n").slice(0, 7).join("\n").slice(0, EXCERPT_LENGTH);
  return `${start.replace(/\s+\S*$/u, "")}…`;
};

/** An address with its scheme, or one an agent wrote short, like `x.com/name/status/1`. */
const ADDRESS =
  /(?<![\w@/.-])(?:https?:\/\/|(?:[a-z0-9-]+\.)+(?:com|org|net|dev|io|ai|co|run)\/)[^\s<>"“”、。「」]+/giu;

export interface O8AskTextPart {
  /** Where it starts in the text. */
  readonly at: number;
  readonly text: string;
  readonly href: string | null;
}

/** An agent's plain text in parts, so the web addresses in it can be opened. */
export const o8AskTextParts = (text: string): ReadonlyArray<O8AskTextPart> => {
  const parts: O8AskTextPart[] = [];
  let end = 0;
  for (const { 0: found, index } of text.matchAll(ADDRESS)) {
    // The sentence around an address ends in these, the address itself hardly ever.
    const address = found.replace(/[.,;:!?'’\])]+$/u, "");
    if (index > end) parts.push({ at: end, text: text.slice(end, index), href: null });
    parts.push({
      at: index,
      text: address,
      href: /^https?:/i.test(address) ? address : `https://${address}`,
    });
    end = index + address.length;
  }
  if (end < text.length) parts.push({ at: end, text: text.slice(end), href: null });
  return parts;
};
