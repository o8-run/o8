import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@oper8/client-runtime/errors";
import {
  describeO8Review,
  dismissedO8ReviewsAtom,
  type EnvironmentO8Review,
  isO8ReviewListed,
  o8ReviewHeadline,
  withO8ReviewDismissed,
} from "@oper8/client-runtime/o8-reviews";
import { o8MergeStageOf, type O8QueuedMerge } from "@oper8/client-runtime/state/o8-merge-queue";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@oper8/client-runtime/state/runtime";
import type { EnvironmentId, ThreadId } from "@oper8/contracts/baseSchemas";
import type { ScopedThreadRef } from "@oper8/contracts/environment";
import type { O8ReviewLoop } from "@oper8/contracts/o8ReviewLoop";
import { part, plural, useGT, useMessages } from "gt-react";
import { XIcon } from "lucide-react";
import { Fragment, useState, type ReactNode } from "react";

import { cn } from "~/lib/utils";
import { requestConfirmDialog } from "../../confirmDialog";
import { useRelativeTimeState } from "../../hooks/useRelativeTimeState";
import { useEnvironmentProviders } from "../../state/environments";
import { o8ReviewLoop } from "../../state/o8ReviewLoop";
import { useAtomCommand } from "../../state/use-atom-command";
import { useRightPanelStore } from "../../rightPanelStore";
import { Button } from "../ui/button";
import { HoldButton } from "../ui/hold-button";
import { ScrollArea } from "../ui/scroll-area";
import { Textarea } from "../ui/textarea";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { ReviewFacts } from "./ReviewFacts";
import { ReviewPictures } from "./ReviewPictures";
import { ReviewPoints } from "./ReviewPoints";

const DOT: Record<O8ReviewLoop["status"], string> = {
  reviewing: "bg-info",
  fixing: "bg-info",
  "awaiting-approval": "bg-warning",
  merging: "bg-info",
  merged: "bg-success",
  closed: "bg-muted-foreground",
  failed: "bg-destructive",
};
/** Green can go in, amber needs a decision, blue is an agent's move. */
export const reviewDot = ({ status, readyReason, mergesItself, newerSha }: O8ReviewLoop) =>
  status !== "awaiting-approval"
    ? DOT[status]
    : mergesItself === true
      ? "bg-info"
      : readyReason === "passed" && newerSha === undefined
        ? "bg-success"
        : DOT[status];

/** Opens something in the thread's side panel; the card stays where it is. */
function PanelLink(props: { readonly onOpen: () => void; readonly children: ReactNode }) {
  return (
    <button
      type="button"
      className="cursor-pointer underline-offset-2 hover:text-foreground hover:underline"
      onClick={props.onOpen}
    >
      {props.children}
    </button>
  );
}

/** Where a merge stands on its way in. */
export function useMergeStageText({ stage, position }: Pick<O8QueuedMerge, "stage" | "position">) {
  const gt = useGT();
  switch (stage) {
    case "checks":
      return gt`Goes in when its checks pass`;
    case "waits":
      return position === null ? gt`Waits its turn` : gt`Number ${{ position }} in line`;
    case "testing":
      return gt`Being tested before it goes in`;
    case "going-in":
      return gt`Going in now`;
    case "stuck":
      return gt`Its host cannot merge it`;
    case "merged":
      return gt`Merged`;
  }
}

/** Takes a merge back that its host has not done yet. */
export function LeaveQueueButton(props: {
  readonly loop: O8ReviewLoop;
  readonly actions: Pick<ReturnType<typeof useReviewActions>, "leaveQueue" | "canLeaveQueue">;
  readonly size: "xs" | "sm" | "compact";
}) {
  const { loop, actions } = props;
  const gt = useGT();
  return loop.status === "merging" && loop.waitsForHost === true ? (
    <Button
      size={props.size}
      variant="outline"
      disabled={!actions.canLeaveQueue}
      onClick={() => void actions.leaveQueue()}
    >
      {loop.mergeQueue === undefined ? gt`Don't merge it yet` : gt`Take it out of the queue`}
    </Button>
  ) : null;
}

/** Whose turn it is and what is left, or how it ended, in a few words. */
function useReviewHeadline(loop: O8ReviewLoop): string {
  const gt = useGT();
  const merge = useMergeStageText({
    stage: o8MergeStageOf(loop),
    position: loop.mergeQueue?.position ?? null,
  });
  const headline = o8ReviewHeadline(loop);
  switch (headline.says) {
    case "reading":
      return gt`Being reviewed`;
    case "checking-fixes":
      return gt`Checking the fixes`;
    case "fixing":
      return headline.count === 0
        ? gt`Being fixed`
        : gt`${plural(
            { count: headline.count },
            {
              one: part`Fixing ${{ count: headline.count }} thing`,
              other: part`Fixing ${{ count: headline.count }} things`,
            },
          )}`;
    case "repairing":
      return headline.kind === "conflict" ? gt`Settling a conflict` : gt`Fixing a failed check`;
    case "testing":
      return gt`Testing before it merges`;
    case "merges-itself":
      return gt`Merges when its checks pass`;
    case "changed-since":
      return gt`New changes, not checked yet`;
    case "nothing-changed":
      return gt`Its author changed nothing`;
    case "needs-you":
      return gt`Needs your decision`;
    case "left":
      return gt`${plural(
        { count: headline.count },
        {
          one: part`${{ count: headline.count }} thing left to fix`,
          other: part`${{ count: headline.count }} things left to fix`,
        },
      )}`;
    case "small-left":
      return gt`${plural(
        { count: headline.count },
        {
          one: part`Ready to merge, ${{ count: headline.count }} small note`,
          other: part`Ready to merge, ${{ count: headline.count }} small notes`,
        },
      )}`;
    case "ready":
      return gt`Ready to merge`;
    case "merging":
      return merge;
    case "merged":
      return gt`Merged`;
    case "merged-itself":
      return gt`Merged on its own`;
    case "closed":
      return gt`Closed`;
    case "stopped":
      return gt`Stopped`;
  }
}

/** The headline, and since when an agent has been at it. */
export function ReviewHeadline({ loop }: { readonly loop: O8ReviewLoop }) {
  const headline = useReviewHeadline(loop);
  const works = loop.status === "reviewing" || loop.status === "fixing";
  const since = useRelativeTimeState(works ? (loop.statusSince ?? null) : null);
  return since.status === "relative" ? `${headline} · ${since.value}` : headline;
}

/** What the change does, three lines of it until it is clicked. */
function Summary({ text }: { readonly text: string }) {
  const [whole, setWhole] = useState(false);
  return (
    <button
      type="button"
      aria-expanded={whole}
      dir="auto"
      className={cn(
        "mx-4 mb-2 cursor-pointer text-start text-sm leading-5 font-light whitespace-pre-line text-muted-foreground",
        whole ? null : "line-clamp-3",
      )}
      onClick={() => setWhole(!whole)}
    >
      {text}
    </button>
  );
}

/** What the answers to a review are called. */
export function useAnswerWords(loop: O8ReviewLoop) {
  const gt = useGT();
  const { waiting, changed, hasOpen } = describeO8Review(loop);
  const fixes = !waiting || (hasOpen && !changed);
  return {
    checkNew: gt`Check again`,
    again: !waiting
      ? gt`Try again`
      : loop.reviewOnly === true
        ? gt`Review again`
        : fixes
          ? gt`Have it fixed`
          : gt`Send back`,
    ask: fixes
      ? gt`Anything to add? You can leave this empty.`
      : gt`What should change? You can leave this empty.`,
  };
}

/** What the owner can do about a review, with the note they are writing for it. */
export function useReviewActions(environmentId: EnvironmentId, loop: O8ReviewLoop) {
  const gt = useGT();
  const m = useMessages();
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const mayApprove = useAtomValue(o8ReviewLoop.approve.permissionAtom(environmentId));
  const maySendBack = useAtomValue(o8ReviewLoop.sendBack.permissionAtom(environmentId));
  const runApprove = useAtomCommand(o8ReviewLoop.approve, { label: "oper8 review approve" });
  const runSendBack = useAtomCommand(o8ReviewLoop.sendBack, { label: "oper8 review send back" });
  const mayLeaveQueue = useAtomValue(o8ReviewLoop.leaveQueue.permissionAtom(environmentId));
  const runLeaveQueue = useAtomCommand(o8ReviewLoop.leaveQueue, {
    label: "oper8 review leave queue",
  });

  /** Whether it worked; says why when it did not. */
  const report = (title: string, result: Awaited<ReturnType<typeof runApprove>>) => {
    if (result._tag === "Success") return true;
    if (isAtomCommandInterrupted(result)) return false;
    const error = squashAtomCommandFailure(result);
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title,
        description: thrownErrorMessage(error, m) ?? String(error),
      }),
    );
    return false;
  };

  const { risk, changed } = describeO8Review(loop);
  const mergeQuestion = () => {
    const { repository, number } = loop;
    const question = gt`Merge #${{ number }} into ${{ repository }}?`;
    const warning =
      risk === "not-passed"
        ? gt`The review did not pass it. It goes in right away.`
        : risk === "test-runs"
          ? gt`Its test still runs. It goes in right away, without waiting for the test.`
          : risk === "test-failed"
            ? gt`It did not pass its test. It goes in right away.`
            : gt`It goes in right away.`;
    return `${question}\n${warning}`;
  };

  /** What became of it: a pull request that changed or conflicts is not merged yet. */
  const approve = async (options?: { readonly confirmed: boolean }) => {
    if (loop.headSha === null || busy) return null;
    if (options?.confirmed !== true && (await requestConfirmDialog(mergeQuestion())) !== true)
      return null;
    setBusy(true);
    const result = await runApprove({
      environmentId,
      input: { loopId: loop.id, headSha: loop.headSha },
    });
    setBusy(false);
    return report(gt`Could not merge`, result) && result._tag === "Success"
      ? result.value.status
      : null;
  };

  const startAgain = async (
    title: string,
    what: Omit<Parameters<typeof runSendBack>[0]["input"], "loopId">,
  ) => {
    if (busy) return false;
    setBusy(true);
    const result = await runSendBack({ environmentId, input: { loopId: loop.id, ...what } });
    setBusy(false);
    if (result._tag === "Success") setNote(null);
    return report(title, result);
  };
  const sendBack = () => {
    const text = note?.trim() ?? "";
    return startAgain(
      loop.reviewOnly === true ? gt`Could not start the review` : gt`Could not send it back`,
      text === "" ? {} : { note: text },
    );
  };
  /** Has the reviewer read what came in since, without asking the author for anything. */
  const checkNew = () => startAgain(gt`Could not start the review`, { toReviewer: true });

  const leaveQueue = async () => {
    if (busy) return false;
    setBusy(true);
    const result = await runLeaveQueue({ environmentId, input: { loopId: loop.id } });
    setBusy(false);
    return report(gt`Could not take it out`, result);
  };

  return {
    note,
    setNote,
    approve,
    sendBack,
    checkNew,
    leaveQueue,
    canLeaveQueue: !busy && mayLeaveQueue,
    mergeQuestion: mergeQuestion(),
    /** Nothing speaks against merging, so there is nothing to read first. */
    mergeIsClean: risk === null && !changed,
    canApprove: !busy && mayApprove && loop.headSha !== null,
    canSendBack: !busy && maySendBack,
  };
}

export function useReviewerName(environmentId: EnvironmentId, loop: O8ReviewLoop): string | null {
  const providers = useEnvironmentProviders().get(environmentId) ?? [];
  const { reviewerModel } = loop;
  if (reviewerModel === null) return null;
  return (
    providers
      .find((provider) => provider.instanceId === reviewerModel.instanceId)
      ?.models.find((model) => model.slug === reviewerModel.model)?.name ?? reviewerModel.model
  );
}

/** Where the links in a review lead. A thread that is already on screen has none. */
export interface ReviewLinks {
  readonly openCode: () => void;
  readonly openFile: (file: string, line: number | undefined) => void;
  readonly openReviewer: (() => void) | null;
  readonly openAuthor: (() => void) | null;
}

/** What the change does, why its review waits, what is left, and then what is behind it. */
export function ReviewRounds(props: {
  readonly environmentId: EnvironmentId;
  readonly loop: O8ReviewLoop;
  readonly links: ReviewLinks;
}) {
  const { environmentId, loop, links } = props;
  const gt = useGT();
  const reviewerName = useReviewerName(environmentId, loop);
  const reviewedBy = reviewerName === null ? null : gt`reviewed by ${{ reviewer: reviewerName }}`;
  const { facts, summary } = describeO8Review(loop);

  const meta: Array<{ readonly key: string; readonly node: ReactNode }> = [
    loop.changes === undefined
      ? null
      : {
          key: "files",
          node: (
            <PanelLink onOpen={links.openCode}>
              {loop.changes.changedFiles === 1
                ? gt`+${{ additions: loop.changes.additions }} −${{ deletions: loop.changes.deletions }} · 1 file`
                : gt`+${{ additions: loop.changes.additions }} −${{ deletions: loop.changes.deletions }} · ${{ files: loop.changes.changedFiles }} files`}
            </PanelLink>
          ),
        },
    reviewedBy === null
      ? null
      : {
          key: "reviewer",
          node:
            links.openReviewer === null ? (
              reviewedBy
            ) : (
              <PanelLink onOpen={links.openReviewer}>{reviewedBy}</PanelLink>
            ),
        },
    links.openAuthor === null
      ? null
      : {
          key: "author",
          node: <PanelLink onOpen={links.openAuthor}>{gt`author thread`}</PanelLink>,
        },
  ].filter((entry) => entry !== null);

  return (
    <div className="pb-1">
      {summary === "" ? null : <Summary text={summary} />}
      <ReviewFacts
        facts={facts.filter((fact) => !isO8ReviewListed(fact))}
        reviewer={reviewerName}
        className="px-4 pb-2 font-light"
      />
      <ReviewPoints loop={loop} onOpenFile={links.openFile} />
      <ReviewPictures environmentId={environmentId} loop={loop} className="px-4 pb-2 font-light" />
      {meta.length === 0 ? null : (
        <p className="px-4 pb-2 text-2xs font-light text-muted-foreground">
          {meta.map(({ key, node }, index) => (
            <Fragment key={key}>
              {index === 0 ? null : " · "}
              {node}
            </Fragment>
          ))}
        </p>
      )}
    </div>
  );
}

/** The owner's answer to a review that waits on them or stopped. */
export function ReviewAnswer(props: {
  readonly loop: O8ReviewLoop;
  readonly actions: ReturnType<typeof useReviewActions>;
  /** A review that passed can be merged from elsewhere on screen. */
  readonly passedMergesElsewhere?: boolean;
}) {
  const { loop, actions } = props;
  const { note, setNote } = actions;
  const gt = useGT();
  const words = useAnswerWords(loop);
  const { waiting, changed } = describeO8Review(loop);
  const passed = loop.readyReason === "passed";
  if (loop.status === "merging" && loop.waitsForHost === true) {
    return (
      <div className="flex justify-end px-4 pt-1 pb-2">
        <LeaveQueueButton loop={loop} actions={actions} size="compact" />
      </div>
    );
  }
  if (!waiting && loop.status !== "failed") return null;
  return (
    <div className="flex flex-col gap-2 px-4 pt-1 pb-2">
      {note === null ? null : (
        <Textarea
          autoFocus
          aria-label={
            loop.reviewOnly === true ? gt`Note for the reviewer` : gt`Note for the author`
          }
          placeholder={words.ask}
          rows={2}
          value={note}
          onChange={(event) => setNote(event.currentTarget.value)}
        />
      )}
      <div className="flex flex-wrap justify-end gap-2">
        {waiting && !changed && !passed ? (
          <Button
            size="compact"
            variant="outline"
            disabled={!actions.canApprove}
            onClick={() => void actions.approve()}
          >
            {gt`Merge anyway`}
          </Button>
        ) : null}
        {changed && loop.reviewOnly === true ? null : (
          <Button
            size="compact"
            variant={passed || changed ? "outline" : "default"}
            disabled={!actions.canSendBack}
            onClick={() => (note === null ? setNote("") : void actions.sendBack())}
          >
            {note === null ? words.again : gt`Send`}
          </Button>
        )}
        {changed ? (
          <Button
            size="compact"
            disabled={!actions.canSendBack}
            onClick={() => void actions.checkNew()}
          >
            {words.checkNew}
          </Button>
        ) : !waiting ||
          !passed ||
          props.passedMergesElsewhere === true ? null : actions.mergeIsClean ? (
          <HoldButton
            key={loop.headSha}
            size="compact"
            label={gt`Hold to merge`}
            question={actions.mergeQuestion}
            disabled={!actions.canApprove}
            onHeld={() => void actions.approve({ confirmed: true })}
          />
        ) : (
          <Button
            size="compact"
            disabled={!actions.canApprove}
            onClick={() => void actions.approve()}
          >
            {gt`Approve & merge`}
          </Button>
        )}
      </div>
    </div>
  );
}

/** A whole review for a list: its rounds in a box of their own, and the answer below them. */
export function ReviewBody(props: {
  readonly environmentId: EnvironmentId;
  readonly loop: O8ReviewLoop;
  readonly actions: ReturnType<typeof useReviewActions>;
  readonly links: ReviewLinks;
}) {
  return (
    <div>
      <ScrollArea scrollFade className="h-auto max-h-[50vh]">
        <ReviewRounds environmentId={props.environmentId} loop={props.loop} links={props.links} />
      </ScrollArea>
      <ReviewAnswer loop={props.loop} actions={props.actions} />
    </div>
  );
}

/** Where a review's links lead from a thread that shows it. */
export function threadReviewLinks(threadRef: ScopedThreadRef, loop: O8ReviewLoop): ReviewLinks {
  const panel = useRightPanelStore.getState;
  const openCode = () =>
    panel().openPullRequest(threadRef, {
      environmentId: threadRef.environmentId,
      projectId: loop.projectId,
      host: loop.host,
      repository: loop.repository,
      number: loop.number,
      url: loop.url,
      detailTab: "code",
    });
  // A review shows in both threads; each links to the other one.
  const threadLink = (threadId: ThreadId | null) =>
    threadId === null || threadId === threadRef.threadId
      ? null
      : () => panel().openThread(threadRef, threadId);
  return {
    openCode,
    // The project's folder does not hold a pull request nobody here wrote; its changes tab does.
    openFile: (file, line) =>
      loop.reviewOnly === true ? openCode() : panel().openFile(threadRef, file, line),
    openReviewer: threadLink(loop.reviewerThreadId),
    openAuthor: loop.reviewOnly === true ? null : threadLink(loop.authorThreadId),
  };
}

export function DismissReview({ environmentId, loop }: EnvironmentO8Review) {
  const gt = useGT();
  const setDismissed = useAtomSet(dismissedO8ReviewsAtom);
  // A server that cannot keep it still leaves it hidden here.
  const putAway = useAtomCommand(o8ReviewLoop.putAway, {
    label: "oper8 review put away",
    reportFailure: false,
  });
  return (
    <button
      type="button"
      aria-label={gt`Dismiss review`}
      className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
      onClick={() => {
        setDismissed((dismissed) => withO8ReviewDismissed(dismissed, loop));
        void putAway({ environmentId, input: { loopId: loop.id } });
      }}
    >
      <XIcon aria-hidden className="size-3.5" />
    </button>
  );
}
