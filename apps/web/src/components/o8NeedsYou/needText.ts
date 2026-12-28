import type { O8Need } from "@oper8/client-runtime/state/o8-needs-you";
import { part, plural, useGT } from "gt-react";

import { plainTitle } from "../o8/reviewNames";
import { jobTitleOf } from "../o8JobLine/jobText";

const LONGEST_TITLE = 120;

/** The question itself, when it is the only one and reads as a title. */
export const questionTitle = ({ questions }: Extract<O8Need, { kind: "question" }>["request"]) => {
  const [first] = questions;
  return questions.length === 1 &&
    first !== undefined &&
    first.question.length <= LONGEST_TITLE &&
    !/[\n`*#|[\]]/.test(first.question)
    ? first.question
    : null;
};

/** What waits, and why, in a title and a few words. */
export function useNeedText(need: O8Need): { readonly title: string; readonly why: string } {
  const gt = useGT();
  switch (need.kind) {
    case "review": {
      const { loop } = need;
      return {
        title: plainTitle(loop.title),
        why:
          loop.status === "failed"
            ? gt`the review stopped`
            : loop.readyReason !== "passed"
              ? gt`needs your decision`
              : loop.error === null
                ? gt`ready to merge`
                : gt`passed, but look at it first`,
      };
    }
    case "question":
      return {
        title: questionTitle(need.request) ?? need.title,
        why: gt`an agent is waiting for your answer`,
      };
    case "approval":
      return {
        title: need.title,
        why:
          need.approval.pushHooks !== undefined || need.approval.requestKind === "command"
            ? gt`asks before it runs a command`
            : need.approval.requestKind === "file-change"
              ? gt`asks before it changes a file`
              : need.approval.requestKind === "file-read"
                ? gt`asks before it reads a file`
                : gt`asks for your permission`,
      };
    case "chat":
      return { title: need.title, why: gt`waits for something only you can do` };
    case "job": {
      const title = jobTitleOf(need.job.task);
      return {
        title,
        why:
          need.behind === 0
            ? gt`this job stopped`
            : gt`${plural(
                { count: need.behind },
                {
                  one: part`stopped, and ${{ count: need.behind }} more job waits for it`,
                  other: part`stopped, and ${{ count: need.behind }} more jobs wait for it`,
                },
              )}`,
      };
    }
  }
}
