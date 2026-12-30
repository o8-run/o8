import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@oper8/client-runtime/errors";
import {
  describeO8Review,
  dismissedO8ReviewsAtom,
  type EnvironmentO8Review,
  withO8ReviewDismissed,
} from "@oper8/client-runtime/o8-reviews";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@oper8/client-runtime/state/runtime";
import type { EnvironmentId, ThreadId } from "@oper8/contracts/baseSchemas";
import type { ScopedThreadRef } from "@oper8/contracts/environment";
import {
  type O8ReviewFinding,
  type O8ReviewFix,
  type O8ReviewLoop,
  type O8ReviewRound,
  o8ReviewTestRuns,
} from "@oper8/contracts/o8ReviewLoop";
import { useGT, useMessages } from "gt-react";
import { XIcon } from "lucide-react";
import { Fragment, useState, type ReactNode } from "react";

import { cn } from "~/lib/utils";
import { requestConfirmDialog } from "../../confirmDialog";
import { useEnvironmentProviders } from "../../state/environments";
import { o8ReviewLoop } from "../../state/o8ReviewLoop";
import { useAtomCommand } from "../../state/use-atom-command";
import { useRightPanelStore } from "../../rightPanelStore";
import { Button } from "../ui/button";
import { HoldButton } from "../ui/hold-button";
import { ScrollArea } from "../ui/scroll-area";
import { Textarea } from "../ui/textarea";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { ReviewPictures } from "./ReviewPictures";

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
export const reviewDot = ({ status, readyReason, mergesItself }: O8ReviewLoop) =>
  status !== "awaiting-approval"
    ? DOT[status]
    : mergesItself === true
      ? "bg-info"
      : readyReason === "passed"
        ? "bg-success"
        : DOT[status];

const shortSha = (sha: string | null) => (sha === null ? "" : sha.slice(0, 7));

/** Opens something in the thread's side panel; the card stays where it is. */
function PanelLink(props: {
  readonly onOpen: () => void;
  readonly children: ReactNode;
  readonly mono?: boolean;
}) {
  return (
    <button
      type="button"
      className={cn(
        "cursor-pointer underline-offset-2 hover:text-foreground hover:underline",
        props.mono ? "font-mono" : null,
      )}
      onClick={props.onOpen}
    >
      {props.children}
    </button>
  );
}

export function useReviewStatusLabel(loop: O8ReviewLoop) {
  const gt = useGT();
  const round = loop.rounds.length;
  switch (loop.status) {
    case "reviewing":
      return gt`Reviewing, round ${{ round }}`;
    case "fixing":
      return gt`Author fixing round ${{ round }}`;
    case "awaiting-approval":
      if (o8ReviewTestRuns(loop)) return gt`Testing before it merges`;
      if (loop.mergesItself === true) return gt`Merges when its checks pass`;
      return loop.readyReason === "rounds-ran-out"
        ? loop.reviewOnly === true
          ? gt`Changes needed`
          : gt`Rounds ran out`
        : loop.readyReason === "author-pushed-nothing"
          ? gt`Author pushed nothing`
          : gt`Ready to merge`;
    case "merging":
      return loop.waitsForHost === true ? gt`Waiting to merge` : gt`Merging`;
    case "merged":
      return loop.mergesItself === true ? gt`Merged on its own` : gt`Merged`;
    case "closed":
      return gt`Closed`;
    case "failed":
      return gt`Stopped`;
  }
}

function FixLine({ fix }: { readonly fix: O8ReviewFix | undefined }) {
  const gt = useGT();
  return (
    <p className="mt-1 text-xs font-light text-muted-foreground">
      {fix === undefined
        ? gt`No answer`
        : fix.outcome === "fixed"
          ? gt`Fixed. ${{ how: fix.how }}`
          : gt`Declined. ${{ how: fix.how }}`}
    </p>
  );
}

function FindingRow(props: {
  readonly finding: O8ReviewFinding;
  readonly fix: O8ReviewFix | undefined;
  readonly answered: boolean;
  readonly onOpenFile: (file: string, line: number | undefined) => void;
}) {
  const { finding } = props;
  const gt = useGT();
  const where =
    finding.file === undefined
      ? null
      : `${finding.file}${finding.line === undefined ? "" : `:${finding.line}`}`;
  return (
    <li className="py-1.5">
      <p className="text-sm leading-snug font-light">
        <span
          className={cn(
            "mr-1.5 text-xs",
            finding.severity === "blocker"
              ? "text-destructive-foreground"
              : finding.severity === "major"
                ? "text-warning-foreground"
                : "text-muted-foreground",
          )}
        >
          {finding.severity}
        </span>
        {finding.title}
        {where === null ? null : (
          <span className="ml-1.5 text-2xs text-muted-foreground">
            <PanelLink mono onOpen={() => props.onOpenFile(finding.file!, finding.line)}>
              {where}
            </PanelLink>
          </span>
        )}
      </p>
      <p className="mt-0.5 text-xs font-light text-muted-foreground">{finding.detail}</p>
      {finding.rule === undefined ? null : (
        <p className="mt-0.5 text-xs font-light text-muted-foreground">
          {gt`Your rule: “${{ rule: finding.rule.quote }}”`}
          <span className="ml-1.5 text-2xs">
            <PanelLink mono onOpen={() => props.onOpenFile(finding.rule!.source, undefined)}>
              {finding.rule.source}
            </PanelLink>
          </span>
        </p>
      )}
      {props.answered ? <FixLine fix={props.fix} /> : null}
    </li>
  );
}

function RoundBlock({
  round,
  reviewOnly,
  onOpenFile,
}: {
  readonly round: O8ReviewRound;
  readonly reviewOnly: boolean;
  readonly onOpenFile: (file: string, line: number | undefined) => void;
}) {
  const gt = useGT();
  const verdict =
    round.verdict === null ? gt`Reviewing` : round.verdict === "pass" ? gt`Passed` : gt`Changes`;
  return (
    <div className="px-4 py-2">
      <p className="text-3xs font-light tracking-wide text-muted-foreground uppercase">
        {gt`Round ${{ round: round.round }}`} · {shortSha(round.reviewedSha)} · {verdict}
      </p>
      {round.summary.trim() === "" ? null : (
        <p className="mt-1 text-sm leading-snug font-light">{round.summary}</p>
      )}
      {round.asked === undefined ? null : (
        <p className="mt-1 text-xs font-light text-muted-foreground">
          <span
            className={cn(
              round.asked.met === "yes"
                ? "text-success-foreground"
                : round.asked.met === "partly"
                  ? "text-warning-foreground"
                  : "text-destructive-foreground",
            )}
          >
            {round.asked.met === "yes"
              ? gt`Does what you asked`
              : round.asked.met === "partly"
                ? gt`Does part of what you asked`
                : gt`Does not do what you asked`}
          </span>
          {round.asked.met === "yes" || round.asked.note.trim() === ""
            ? null
            : ` · ${round.asked.note}`}
        </p>
      )}
      {round.findings.length === 0 ? null : (
        <ul className="m-0 list-none p-0">
          {round.findings.map((finding) => (
            <FindingRow
              key={finding.id}
              finding={finding}
              fix={round.fixes.find((fix) => fix.findingId === finding.id)}
              answered={round.fixedAt !== null}
              onOpenFile={onOpenFile}
            />
          ))}
        </ul>
      )}
      {round.sendBackNote === undefined ? null : (
        <p className="mt-1 text-xs font-light text-muted-foreground">
          {reviewOnly
            ? gt`Your note: ${{ note: round.sendBackNote }}`
            : gt`Sent back: ${{ note: round.sendBackNote }}`}
        </p>
      )}
    </div>
  );
}

/** How the project's own test of the change went, unless the reason above already says it. */
function TestLine({ loop }: { readonly loop: O8ReviewLoop }) {
  const gt = useGT();
  const { test } = loop;
  if (test === undefined || test.headSha !== loop.headSha) return null;
  const command = <code className="font-mono text-2xs">{test.command}</code>;
  return (
    <p className="px-4 pb-2 text-xs font-light text-muted-foreground">
      {test.outcome === null
        ? gt`Testing it with the newest version of the project`
        : test.outcome === "passed"
          ? gt`Passed its test with the newest version of the project`
          : gt`Did not pass its test`}
      {" · "}
      {command}
    </p>
  );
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

  const { risk } = describeO8Review(loop);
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

  const sendBack = async () => {
    if (busy) return false;
    setBusy(true);
    const text = note?.trim() ?? "";
    const result = await runSendBack({
      environmentId,
      input: { loopId: loop.id, ...(text === "" ? {} : { note: text }) },
    });
    setBusy(false);
    if (result._tag === "Success") setNote(null);
    return report(
      loop.reviewOnly === true ? gt`Could not start the review` : gt`Could not send it back`,
      result,
    );
  };

  return {
    note,
    setNote,
    approve,
    sendBack,
    mergeQuestion: mergeQuestion(),
    /** Nothing speaks against merging, so there is nothing to read first. */
    mergeIsClean: risk === null,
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

/** Why a review stopped or waits, then what it found, newest round first. */
export function ReviewRounds(props: {
  readonly environmentId: EnvironmentId;
  readonly loop: O8ReviewLoop;
  readonly links: ReviewLinks;
}) {
  const { environmentId, loop, links } = props;
  const gt = useGT();
  const reviewerName = useReviewerName(environmentId, loop);
  const reviewedBy = reviewerName === null ? null : gt`reviewed by ${{ reviewer: reviewerName }}`;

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
    // Each round names the commit it read; the head only adds something once it moved on.
    loop.headSha !== null && loop.headSha !== loop.rounds.at(-1)?.reviewedSha
      ? { key: "sha", node: shortSha(loop.headSha) }
      : null,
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
      {loop.error === null ? null : (
        <p
          className={cn(
            "px-4 pb-2 text-xs font-light",
            // A passed review that waits for its owner has nothing wrong with it.
            loop.status === "failed" ? "text-destructive-foreground" : "text-warning-foreground",
          )}
        >
          {loop.error}
        </p>
      )}
      <TestLine loop={loop} />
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
      <ReviewPictures environmentId={environmentId} loop={loop} className="px-4 pb-2 font-light" />
      {loop.rounds.toReversed().map((round) => (
        <RoundBlock
          key={round.round}
          round={round}
          reviewOnly={loop.reviewOnly === true}
          onOpenFile={links.openFile}
        />
      ))}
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
  const waiting = loop.status === "awaiting-approval";
  const passed = loop.readyReason === "passed";
  if (!waiting && loop.status !== "failed") return null;
  return (
    <div className="flex flex-col gap-2 px-4 pt-1 pb-2">
      {note === null ? null : (
        <Textarea
          autoFocus
          aria-label={
            loop.reviewOnly === true ? gt`Note for the reviewer` : gt`Note for the author`
          }
          placeholder={gt`What should change? You can leave this empty.`}
          rows={2}
          value={note}
          onChange={(event) => setNote(event.currentTarget.value)}
        />
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          size="compact"
          variant="outline"
          disabled={!actions.canSendBack}
          onClick={() => (note === null ? setNote("") : void actions.sendBack())}
        >
          {note !== null ? gt`Send` : loop.reviewOnly === true ? gt`Review again` : gt`Send back`}
        </Button>
        {!waiting ||
        (passed && props.passedMergesElsewhere === true) ? null : actions.mergeIsClean ? (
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
            variant={passed ? "default" : "outline"}
            disabled={!actions.canApprove}
            onClick={() => void actions.approve()}
          >
            {passed ? gt`Approve & merge` : gt`Merge anyway`}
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
