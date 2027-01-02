import { useAtomValue } from "@effect/atom-react";
import { plainTitle } from "@oper8/client-runtime/o8-reviews";
import type {
  O8MergeQueue,
  O8MergeStage,
  O8QueuedMerge,
} from "@oper8/client-runtime/state/o8-merge-queue";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { cn } from "../../lib/utils";
import { o8MergeQueuesAtom } from "../../state/o8MergeQueue";
import { AnimatedHeight } from "../AnimatedHeight";
import { LeaveQueueButton, useMergeStageText, useReviewActions } from "../o8/O8ReviewCard";
import type { ReviewOpens } from "../o8/O8ReviewsList";
import { RelativeTimeLabel } from "../sidebar/SidebarThreadRow";
import { Button } from "../ui/button";

/** The branch and the place where it joins the main line. */
const LOOK: Record<O8MergeStage, { readonly branch: string; readonly dot: string }> = {
  merged: { branch: "stroke-success", dot: "size-2 bg-success" },
  "going-in": { branch: "stroke-info", dot: "size-2 bg-info" },
  testing: { branch: "stroke-info", dot: "size-2 bg-info" },
  waits: { branch: "stroke-muted-foreground/35", dot: "size-1.5 bg-muted-foreground" },
  checks: {
    branch: "stroke-muted-foreground/35 [stroke-dasharray:3_3]",
    dot: "size-1.5 bg-muted-foreground",
  },
  stuck: { branch: "stroke-warning", dot: "size-2 bg-warning" },
};

const MAIN_LINE = "absolute start-[3.25px] w-[1.5px]";
const lineOf = (stage: O8MergeStage | undefined) =>
  stage === "merged" ? "bg-success" : "bg-muted-foreground/25";

/**
 * One row's piece of the drawing: the main line runs down, and the branch comes in from the side.
 * After the merge queue in Flo's affectUI (https://affectui.com); no code was taken from it.
 */
function Rail(props: { readonly stage: O8MergeStage; readonly last: boolean }) {
  const { branch, dot } = LOOK[props.stage];
  const ease =
    "transition-[background-color,stroke] duration-280 ease-out motion-reduce:transition-none";
  return (
    <span aria-hidden className="relative w-7 shrink-0 self-stretch">
      <span
        className={cn(
          MAIN_LINE,
          ease,
          "top-0",
          props.last ? "h-4.5" : "bottom-0",
          lineOf(props.stage),
        )}
      />
      <svg
        width={18}
        height={20}
        fill="none"
        strokeWidth={1.5}
        className="absolute start-1 top-0 rtl:-scale-x-100"
      >
        <path d="M14 3v5a10 10 0 0 1-10 10H0" className={cn(ease, branch)} />
      </svg>
      <span className="absolute start-0 top-3.5 flex size-2 items-center justify-center">
        <span className={cn("shrink-0 rounded-full", ease, dot)} />
      </span>
    </span>
  );
}

function Row(
  props: ReviewOpens & {
    readonly merge: O8QueuedMerge;
    readonly last: boolean;
    readonly open: boolean;
    readonly onToggle: () => void;
  },
) {
  const { merge, open } = props;
  const { environmentId, loop, stage } = merge;
  const gt = useGT();
  const says = useMergeStageText(merge);
  const actions = useReviewActions(environmentId, loop);
  const chat = loop.reviewOnly === true ? loop.reviewerThreadId : loop.authorThreadId;
  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        className="flex w-full cursor-pointer items-start rounded-xl px-4 text-left outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        onClick={props.onToggle}
      >
        <Rail stage={stage} last={props.last} />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5 py-2">
          <span
            className={cn("text-sm leading-5 break-words", open ? null : "line-clamp-2")}
            dir="auto"
          >
            {plainTitle(loop.title)}
          </span>
          <span className="text-xs text-muted-foreground">{says}</span>
        </span>
        <span className="shrink-0 py-2 ps-3 text-xs leading-5 text-muted-foreground tabular-nums">
          <RelativeTimeLabel timestamp={merge.since} />
        </span>
      </button>
      <AnimatedHeight>
        {open ? (
          <div className="flex flex-wrap items-center gap-2 pt-1 pr-1.5 pb-3 pl-11">
            <LeaveQueueButton loop={loop} actions={actions} size="sm" />
            <div className="ml-auto flex">
              <Button
                size="sm"
                variant="ghost-muted"
                onClick={() =>
                  props.onOpenPullRequest({
                    environmentId,
                    threadId: null,
                    projectId: loop.projectId,
                    host: loop.host,
                    repository: loop.repository,
                    number: loop.number,
                    url: loop.url,
                  })
                }
              >
                {gt`See the change`}
              </Button>
              {chat === null ? null : (
                <Button
                  size="sm"
                  variant="ghost-muted"
                  onClick={() => props.onOpenThread(environmentId, chat)}
                >
                  {gt`Open the chat`}
                </Button>
              )}
            </div>
          </div>
        ) : null}
      </AnimatedHeight>
    </li>
  );
}

function Queue(props: ReviewOpens & { readonly queue: O8MergeQueue }) {
  const { queue, ...opens } = props;
  const { repository, baseBranch, merges } = queue;
  const [open, setOpen] = useState<string | null>(null);
  return (
    <div>
      <p className="flex h-7 items-center px-4 font-mono text-2xs text-muted-foreground">
        <span aria-hidden className="relative w-7 shrink-0 self-stretch">
          <span className={cn(MAIN_LINE, "top-3.5 bottom-0", lineOf(merges[0]?.stage))} />
          <span className="absolute start-0.25 top-[11px] size-1.5 rounded-full bg-muted-foreground" />
        </span>
        <span className="truncate" dir="ltr">
          {[baseBranch, repository.slice(repository.lastIndexOf("/") + 1)]
            .filter((part) => part !== null)
            .join(" · ")}
        </span>
      </p>
      <ul>
        {merges.map((merge, index) => (
          <Row
            key={merge.key}
            merge={merge}
            last={index === merges.length - 1}
            open={merge.key === open}
            onToggle={() => setOpen(merge.key === open ? null : merge.key)}
            {...opens}
          />
        ))}
      </ul>
    </div>
  );
}

/** What is on its way in, drawn as branches joining the one they go into. */
export function MergeQueues(props: ReviewOpens) {
  const queues = useAtomValue(o8MergeQueuesAtom);
  if (queues.length === 0) return null;
  return (
    <section className="flex flex-col gap-1 pt-4">
      <h2 className="px-4 text-xs text-muted-foreground">
        <T>Merge queue</T>
      </h2>
      {queues.map((queue) => (
        <Queue key={queue.key} queue={queue} {...props} />
      ))}
    </section>
  );
}
