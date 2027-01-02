import { o8ReviewHeadline, plainTitle } from "@oper8/client-runtime/o8-reviews";
import { o8ReportWords } from "@oper8/client-runtime/state/o8-customer-reports";
import { o8JobTitle } from "@oper8/client-runtime/state/o8-job-line";
import { type O8Need, o8QuestionTitle } from "@oper8/client-runtime/state/o8-needs-you";
import { part, plural, useGT } from "gt-react";

import { useO8Ask } from "../../state/o8Ask";

/** What waits, and why, in a title and a few words. */
export function useNeedText(need: O8Need): { readonly title: string; readonly why: string } {
  const gt = useGT();
  const ask = useO8Ask(need.kind === "question" ? need.request.requestId : undefined);
  if (ask !== undefined) {
    const { title, reach } = ask.action;
    return {
      title,
      why:
        reach === "here"
          ? gt`wants your yes, stays on this computer`
          : reach === "outside"
            ? gt`wants your yes, leaves this computer`
            : reach === "access"
              ? gt`wants your yes, lets someone in`
              : gt`wants your yes, costs money`,
    };
  }
  switch (need.kind) {
    case "review": {
      const { loop } = need;
      const headline = o8ReviewHeadline(loop);
      return {
        title: plainTitle(loop.title),
        why:
          loop.status === "failed"
            ? gt`the review stopped`
            : loop.newerSha !== undefined
              ? gt`changed, and not checked again yet`
              : headline.says === "left"
                ? gt`${plural(
                    { count: headline.count },
                    {
                      one: part`${{ count: headline.count }} thing left to fix`,
                      other: part`${{ count: headline.count }} things left to fix`,
                    },
                  )}`
                : loop.readyReason !== "passed"
                  ? gt`needs your decision`
                  : loop.error === null
                    ? gt`ready to merge`
                    : gt`passed, but look at it first`,
      };
    }
    case "question":
      return {
        title: o8QuestionTitle(need.request) ?? need.title,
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
    case "mail":
      return { title: need.item.ask, why: gt`Mail from ${{ from: need.item.from }}` };
    case "chat":
      return { title: need.title, why: gt`waits for something only you can do` };
    case "report": {
      const { page } = need.report;
      return {
        title: o8ReportWords(need.report).title,
        why: page === null ? gt`reported by a customer` : gt`reported by a customer on ${{ page }}`,
      };
    }
    case "job": {
      const title = o8JobTitle(need.job.task);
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
