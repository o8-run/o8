import type { OrchestrationV2TurnItem } from "@oper8/contracts/orchestrationV2";
import type { UserInputAttachmentAnswerPayload } from "@oper8/contracts/providerPolicy";
import { questionAnswerEntries } from "@oper8/shared/questionAnswers";
import { mSource, msg, type M } from "gt-i18n";

import { isO8AskRequest } from "../state/o8AskQuestion.ts";

export function userInputRequestQuestions(item: OrchestrationV2TurnItem | undefined) {
  return item?.type === "user_input_request" ? item.questions : undefined;
}

export function noneSelectedLabel(resolve: M = mSource) {
  return resolve(msg("None selected"));
}

export function getQuestionAnswerHistory(
  answer: UserInputAttachmentAnswerPayload,
  questions: ReturnType<typeof userInputRequestQuestions>,
  resolve: M = mSource,
) {
  const entries = questionAnswerEntries(answer, questions).map(({ noneSelected, ...entry }) => ({
    ...entry,
    text: noneSelected ? noneSelectedLabel(resolve) : entry.text,
  }));
  const preview =
    entries
      .map((entry) => entry.text)
      .filter(Boolean)
      .join(" · ") ||
    entries.flatMap((entry) => entry.attachments.map((file) => file.name)).join(", ");
  return { entries, preview: preview.replace(/\s+/g, " ").trim() };
}

/** The questions on one line, without the marks that style them. Of an ask only its title. */
export function getQuestionTextPreview(answer: UserInputAttachmentAnswerPayload): string {
  const isAsk = isO8AskRequest(answer.requestId);
  return Object.values(answer.questionTextById ?? {})
    .map((text) =>
      (isAsk ? (text.trim().split("\n", 1)[0] ?? "") : text)
        .replace(/\*\*(\S|\S.*?\S)\*\*/g, "$1")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter(Boolean)
    .join(" · ");
}
