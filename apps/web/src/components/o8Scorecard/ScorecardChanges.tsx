import { plainTitle } from "@oper8/client-runtime/o8-reviews";
import type { EnvironmentId } from "@oper8/contracts/baseSchemas";
import type { O8ScorecardChange } from "@oper8/contracts/o8Scorecard";
import { useGT } from "gt-react";
import { MessageSquareIcon } from "lucide-react";
import { useState } from "react";

import { textDirection } from "../../textDirection";
import type { ReviewOpens } from "../o8/O8ReviewsList";
import { nameOf } from "../o8/reviewNames";
import { Button } from "../ui/button";
import { useScorecardWords } from "./scorecardWords";

const SHOWN_AT_A_TIME = 40;

/** The pull requests behind a number. Each opens itself, or the chat that wrote it. */
export function ScorecardChanges(
  props: ReviewOpens & {
    readonly environmentId: EnvironmentId;
    readonly changes: ReadonlyArray<O8ScorecardChange>;
  },
) {
  const { environmentId, changes } = props;
  const gt = useGT();
  const words = useScorecardWords();
  const [shown, setShown] = useState(SHOWN_AT_A_TIME);
  const several = changes.some(({ repository }) => repository !== changes[0]?.repository);
  return (
    <div className="flex flex-col pt-1">
      {changes.slice(0, shown).map((change) => {
        const { projectId, host, repository, number, url } = change;
        const chat = change.authorThreadId ?? change.reviewerThreadId;
        const time = change.minutesToMerge === null ? null : words.minutes(change.minutesToMerge);
        return (
          <div key={url} className="flex items-center gap-1 rounded-lg pr-1 hover:bg-accent/60">
            <button
              type="button"
              className="flex min-w-0 flex-1 cursor-pointer flex-col py-2 pl-2.5 text-left"
              onClick={() =>
                props.onOpenPullRequest({
                  environmentId,
                  // The app holds only the newest finished chats, and a card needs one it holds.
                  threadId: null,
                  projectId,
                  host,
                  repository,
                  number,
                  url,
                })
              }
            >
              <span className="line-clamp-2 text-sm break-words" dir={textDirection(change.title)}>
                {plainTitle(change.title)}
              </span>
              <span className="truncate text-xs text-muted-foreground tabular-nums">
                {[`${several ? `${nameOf(repository)} ` : ""}#${number}`, words.cost(change), time]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </button>
            {chat === null ? null : (
              <Button
                size="icon-sm"
                variant="ghost-muted"
                aria-label={gt`Open the chat for #${{ number }}`}
                onClick={() => props.onOpenThread(environmentId, chat)}
              >
                <MessageSquareIcon />
              </Button>
            )}
          </div>
        );
      })}
      {changes.length > shown ? (
        <Button
          size="compact"
          variant="ghost-muted"
          className="mt-1 ml-1 self-start"
          onClick={() => setShown(shown + SHOWN_AT_A_TIME)}
        >
          {gt`Show more`}
        </Button>
      ) : null}
    </div>
  );
}
