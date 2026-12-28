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
