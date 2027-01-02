import {
  moreStepsLabel,
  testOutcomeLabel,
  type WorkOutcome,
} from "@oper8/client-runtime/work-log/o8-work-outcome";
import { useMessages } from "gt-react";
import { cn } from "~/lib/utils";
import { DiffStatLabel } from "../chat/DiffStatLabel";

/** What a finished step came to, right after the sentence that names it. */
export function WorkOutcomeDetails({ outcome }: { outcome: WorkOutcome }) {
  const m = useMessages();
  return (
    <span className="flex shrink-0 items-baseline gap-2 text-xs tabular-nums">
      {outcome.diff ? <DiffStatLabel layout="inline" {...outcome.diff} /> : null}
      {outcome.tests ? (
        <span
          className={cn(
            outcome.tests.failed > 0
              ? "text-diff-deletion-foreground"
              : "text-diff-addition-foreground",
          )}
        >
          {testOutcomeLabel(outcome.tests, m)}
        </span>
      ) : null}
      {outcome.more ? (
        <span className="text-muted-foreground">{moreStepsLabel(outcome.more, m)}</span>
      ) : null}
    </span>
  );
}
