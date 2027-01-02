import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@oper8/client-runtime/errors";
import {
  type EnvironmentO8Review,
  type EnvironmentO8RuleOffer,
  groupO8Reviews,
  dismissedO8ReviewsAtom,
  isO8ReviewDismissed,
  plainTitle,
} from "@oper8/client-runtime/o8-reviews";
import type { EnvironmentPullRequestEntry } from "@oper8/client-runtime/pull-request-list-merge";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@oper8/client-runtime/state/runtime";
import type { EnvironmentId, ProjectId, ThreadId } from "@oper8/contracts/baseSchemas";
import { useGT, useMessages } from "gt-react";
import { ChartNoAxesColumnIcon, ScrollTextIcon } from "lucide-react";
import { useState } from "react";

import { cn } from "~/lib/utils";
import { useConnectedEnvironmentIds } from "../../state/environments";
import { everyO8ReviewAtom, o8ReviewLoop } from "../../state/o8ReviewLoop";
import { usePullRequestList } from "../../state/pullRequests";
import { useAtomCommand } from "../../state/use-atom-command";
import { AnimatedHeight } from "../AnimatedHeight";
import { JobLineSection } from "../o8JobLine/JobLineSection";
import { O8Scorecard } from "../o8Scorecard/O8Scorecard";
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import { Button } from "../ui/button";
import { HoldButton } from "../ui/hold-button";
import { ScrollArea } from "../ui/scroll-area";
import { stackedThreadToast, toastManager } from "../ui/toast";
import {
  DismissReview,
  ReviewBody,
  type ReviewLinks,
  reviewDot,
  useReviewActions,
  ReviewHeadline,
} from "./O8ReviewCard";
import { Group, Row } from "./ReviewRows";
import { useAnswerRule } from "./RuleOfferCard";
import { nameOf } from "./reviewNames";

/** More open pull requests than this wait behind a button. */
const FIRST_SHOWN = 6;
const MOST_READ = 100;

export interface ReviewOpens {
  readonly onOpenThread: (environmentId: EnvironmentId, threadId: ThreadId) => void;
  /** `threadId` is the thread the pull request belongs to here, if one does. */
  readonly onOpenPullRequest: (pullRequest: {
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId | null;
    readonly projectId: ProjectId;
    readonly host: string;
    readonly repository: string;
    readonly number: number;
    readonly url: string;
  }) => void;
}

function ReviewRow(props: EnvironmentO8Review & ReviewOpens) {
  const { environmentId, loop } = props;
  const gt = useGT();
  const actions = useReviewActions(environmentId, loop);
  const [open, setOpen] = useState(false);
  const waits = loop.status === "awaiting-approval" || loop.status === "failed";
  const merged = loop.status === "merged";
  const thread = loop.reviewerThreadId ?? loop.authorThreadId;
  const openPullRequest = () =>
    props.onOpenPullRequest({
      environmentId,
      // The app holds only the newest finished chats, and a card needs one it holds.
      threadId: merged ? null : thread,
      projectId: loop.projectId,
      host: loop.host,
      repository: loop.repository,
      number: loop.number,
      url: loop.url,
    });
  const { reviewerThreadId } = loop;
  const links: ReviewLinks = {
    openCode: openPullRequest,
    openFile: openPullRequest,
    openReviewer:
      reviewerThreadId === null ? null : () => props.onOpenThread(environmentId, reviewerThreadId),
    openAuthor:
      loop.reviewOnly === true
        ? null
        : () => props.onOpenThread(environmentId, loop.authorThreadId),
  };
  const said = loop.error ?? loop.rounds.at(-1)?.summary.trim() ?? "";
  return (
    <div className={cn("rounded-lg", open && "bg-accent/40")}>
      <Row
        mark={<span className={cn("size-1.5 rounded-full", reviewDot(loop))} />}
        title={plainTitle(loop.title)}
        detail={[`${nameOf(loop.repository)} #${loop.number}`, said].filter(Boolean).join(" · ")}
        {...(waits ? { expanded: open } : {})}
        onClick={() => {
          if (waits) setOpen(!open);
          else if (merged) openPullRequest();
          else props.onOpenThread(environmentId, thread);
        }}
        end={
          loop.readyReason === "passed" &&
          loop.newerSha === undefined &&
          loop.mergesItself !== true &&
          waits &&
          !open ? (
            actions.mergeIsClean ? (
              <HoldButton
                key={loop.headSha}
                size="compact"
                variant="outline"
                label={gt`Hold to merge`}
                question={actions.mergeQuestion}
                disabled={!actions.canApprove}
                onHeld={() => void actions.approve({ confirmed: true })}
              />
            ) : (
              <Button
                size="compact"
                variant="outline"
                disabled={!actions.canApprove}
                onClick={() => void actions.approve()}
              >
                {gt`Merge`}
              </Button>
            )
          ) : (
            <>
              <span className="shrink-0 text-xs text-muted-foreground">
                <ReviewHeadline loop={loop} />
              </span>
              {loop.status === "failed" ? (
                <DismissReview environmentId={environmentId} loop={loop} />
              ) : null}
            </>
          )
        }
      />
      <AnimatedHeight>
        {open && waits ? (
          <ReviewBody environmentId={environmentId} loop={loop} actions={actions} links={links} />
        ) : null}
      </AnimatedHeight>
    </div>
  );
}

function RuleRow(props: EnvironmentO8RuleOffer & Pick<ReviewOpens, "onOpenThread">) {
  const { environmentId, offer } = props;
  const gt = useGT();
  const allowed = useAtomValue(o8ReviewLoop.answerRule.permissionAtom(environmentId));
  const answer = useAnswerRule(environmentId, offer);
  return (
    <Row
      mark={<ScrollTextIcon className="size-3.5 text-muted-foreground" />}
      title={offer.rule}
      wholeTitle
      detail={
        offer.status === "adding"
          ? gt`Adding the rule`
          : offer.status === "failed"
            ? (offer.error ?? gt`Could not add the rule`)
            : gt`Make it a rule? Found in ${{ count: offer.pullRequests.length }} pull requests`
      }
      onClick={() => props.onOpenThread(environmentId, offer.threadId)}
      end={
        offer.status === "adding" || !allowed ? null : (
          <div className="flex shrink-0 gap-1">
            <Button size="compact" variant="ghost" onClick={() => void answer(false)}>
              {gt`Not now`}
            </Button>
            <Button size="compact" variant="outline" onClick={() => void answer(true)}>
              {offer.status === "failed" ? gt`Try again` : gt`Yes`}
            </Button>
          </div>
        )
      }
    />
  );
}

function OpenRow(props: { readonly entry: EnvironmentPullRequestEntry } & ReviewOpens) {
  const { entry } = props;
  const { environmentId, projectId, host, repository, number, url } = entry;
  const gt = useGT();
  const m = useMessages();
  const [asking, setAsking] = useState(false);
  const allowed = useAtomValue(o8ReviewLoop.review.permissionAtom(environmentId));
  const review = useAtomCommand(o8ReviewLoop.review, { label: "oper8 review a pull request" });
  const ask = async () => {
    setAsking(true);
    const result = await review({ environmentId, input: { projectId, host, repository, number } });
    setAsking(false);
    if (result._tag === "Success" || isAtomCommandInterrupted(result)) return;
    const error = squashAtomCommandFailure(result);
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: gt`Could not start the review`,
        description: thrownErrorMessage(error, m) ?? String(error),
      }),
    );
  };
  const Icon = entry.isDraft ? PullRequestGlyph.draft : PullRequestGlyph.pullRequest;
  return (
    <Row
      mark={<Icon className="size-3.5 text-muted-foreground" />}
      title={plainTitle(entry.title)}
      detail={[`${nameOf(repository)} #${number}`, entry.author?.login].filter(Boolean).join(" · ")}
      onClick={() =>
        props.onOpenPullRequest({
          environmentId,
          threadId: null,
          projectId,
          host,
          repository,
          number,
          url,
        })
      }
      end={
        <Button
          size="compact"
          variant="outline"
          disabled={asking || !allowed}
          onClick={() => void ask()}
        >
          {asking ? gt`Opening...` : gt`Review`}
        </Button>
      }
    />
  );
}

/** Every project's pull requests by whose move it is: the owner's, an agent's, or nobody's yet. */
export function O8ReviewsList(props: ReviewOpens) {
  const gt = useGT();
  const [showAll, setShowAll] = useState(false);
  const [scorecard, setScorecard] = useState(false);
  const { reviews, rules, isPending } = useAtomValue(everyO8ReviewAtom);
  const dismissed = useAtomValue(dismissedO8ReviewsAtom);
  const open = usePullRequestList(
    useConnectedEnvironmentIds().map((environmentId) => ({
      environmentId,
      input: { state: "open" as const, limit: MOST_READ },
    })),
  );
  const { waiting, running, merged, unreviewed } = groupO8Reviews(
    reviews.filter(({ loop }) => !isO8ReviewDismissed(dismissed, loop)),
    // Without the reviews, every pull request would look like one nobody has reviewed.
    isPending ? [] : (open.data?.entries ?? []),
  );
  const shown = showAll ? unreviewed : unreviewed.slice(0, FIRST_SHOWN);
  const count = waiting.length + rules.length + running.length + merged.length + unreviewed.length;
  const loading = isPending || open.awaitingFirstAnswer;
  const rowsOf = (list: ReadonlyArray<EnvironmentO8Review>) =>
    list.map(({ environmentId, loop }) => (
      <ReviewRow
        key={`${environmentId}:${loop.id}`}
        environmentId={environmentId}
        loop={loop}
        onOpenThread={props.onOpenThread}
        onOpenPullRequest={props.onOpenPullRequest}
      />
    ));
  if (scorecard) return <O8Scorecard {...props} onBack={() => setScorecard(false)} />;
  return (
    <ScrollArea scrollFade className="min-h-0 flex-1">
      <div className="px-1.5 pb-3">
        {waiting.length + rules.length > 0 ? (
          <Group title={gt`Waiting on you`}>
            {rowsOf(waiting)}
            {rules.map(({ environmentId, offer }) => (
              <RuleRow
                key={`${environmentId}:${offer.id}`}
                environmentId={environmentId}
                offer={offer}
                onOpenThread={props.onOpenThread}
              />
            ))}
          </Group>
        ) : null}
        <JobLineSection
          onOpenThread={props.onOpenThread}
          onOpenPullRequest={props.onOpenPullRequest}
        />
        {running.length > 0 ? <Group title={gt`In review`}>{rowsOf(running)}</Group> : null}
        {merged.length > 0 ? <Group title={gt`Merged on its own`}>{rowsOf(merged)}</Group> : null}
        {shown.length > 0 ? (
          <Group title={gt`Not reviewed yet`}>
            {shown.map((entry) => (
              <OpenRow
                key={entry.url}
                entry={entry}
                onOpenThread={props.onOpenThread}
                onOpenPullRequest={props.onOpenPullRequest}
              />
            ))}
          </Group>
        ) : null}
        {unreviewed.length > shown.length ? (
          <Button
            size="compact"
            variant="ghost-muted"
            className="mt-1 ml-1"
            onClick={() => setShowAll(true)}
          >
            {gt`Show all ${{ count: unreviewed.length }}`}
          </Button>
        ) : null}
        {count === 0 ? (
          <p className="px-2.5 pt-3 text-sm text-muted-foreground">
            {loading ? gt`Looking for pull requests` : gt`Nothing is waiting on you.`}
          </p>
        ) : null}
        {open.error !== null && !loading ? (
          <p className="px-2.5 pt-3 text-xs text-muted-foreground">
            {gt`Some pull requests could not be read.`}
          </p>
        ) : null}
        <Button
          size="compact"
          variant="ghost-muted"
          className="mt-3 ml-1"
          onClick={() => setScorecard(true)}
        >
          <ChartNoAxesColumnIcon />
          {gt`What the reviews caught and cost`}
        </Button>
      </div>
    </ScrollArea>
  );
}
