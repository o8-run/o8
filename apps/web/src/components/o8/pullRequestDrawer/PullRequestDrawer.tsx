import { useAtomValue } from "@effect/atom-react";
import { dismissedO8ReviewsAtom, isO8ReviewDismissed } from "@oper8/client-runtime/o8-reviews";
import {
  currentPullRequestDetail,
  isBaseMergeCommit,
  resolvePullRequestDrawerState,
  type PullRequestDrawerState,
} from "@oper8/client-runtime/pull-request-drawer";
import {
  allowedPullRequestMergeMethods,
  canPerformPullRequestAction,
} from "@oper8/client-runtime/pull-request-actions";
import { sourceControlClients } from "@oper8/client-runtime/source-control-clients";
import type { EnvironmentId } from "@oper8/contracts/baseSchemas";
import type { ScopedThreadRef } from "@oper8/contracts/environment";
import type { O8ReviewLoop } from "@oper8/contracts/o8ReviewLoop";
import type { PullRequestDetail, PullRequestRef } from "@oper8/contracts/pullRequest";
import type { ThreadLinkedPullRequest } from "@oper8/contracts/threadPullRequest";
import { part, plural, useGT, useMessages } from "gt-react";
import { ChevronDownIcon, XIcon } from "lucide-react";
import { type ReactNode, useEffect, useId, useState } from "react";

import type { DraftId } from "~/composerDraftStore";
import { cn } from "~/lib/utils";
import { useRightPanelStore, withPullRequestUrlHost } from "../../../rightPanelStore";
import { o8ReviewLoop } from "../../../state/o8ReviewLoop";
import { pullRequestEnvironment } from "../../../state/pullRequests";
import { useEnvironmentQuery } from "../../../state/query";
import { usePullRequestStack } from "../../../state/usePullRequestStack";
import { useUiStateStore } from "../../../uiStateStore";
import { AnimatedHeight } from "../../AnimatedHeight";
import { ComposerBanner } from "../../chat/ComposerBanner";
import {
  allowsSinglePullRequestMerge,
  buildFixFindingHandoff,
  buildResolveConflictsPrompt,
  resolvePullRequestMergeMethod,
} from "../../pullRequest/pullRequestDetail.logic";
import {
  type PullRequestThreadTask,
  usePullRequestActionRunner,
  usePullRequestDefaultMergeMethodResolver,
  writeHandoffToComposer,
} from "../../pullRequest/usePullRequestActions";
import {
  internPullRequestReference,
  pullRequestPanelReference,
  pullRequestRefKey,
  usePullRequestDetail,
} from "../../pullRequest/usePullRequestDetail";
import { Button } from "../../ui/button";
import { HoldButton } from "../../ui/hold-button";
import { ScrollArea } from "../../ui/scroll-area";
import { SharedTooltipTrigger } from "../../ui/shared-tooltip";
import { toastManager } from "../../ui/toast";
import {
  DismissReview,
  ReviewAnswer,
  ReviewHeadline,
  ReviewRounds,
  threadReviewLinks,
  useMergeStageText,
  useReviewActions,
} from "../O8ReviewCard";
import { BranchDrawing, ConflictFiles, type BranchDrawingState } from "./BranchDrawing";
import { CheckRows } from "./CheckRows";
import { DrawerMark } from "./ChecksRing";

/** How often an agent's checkout is asked which conflicts it has settled, while someone looks. */
const RESOLVING_POLL_MS = 3_000;

type Kind = PullRequestDrawerState["kind"];

const TONE: Partial<Record<Kind, string>> = {
  merged: "text-merged",
  stopped: "text-destructive-foreground",
  "check-failed": "text-destructive-foreground",
  conflicts: "text-warning-foreground",
  "changes-needed": "text-warning-foreground",
  "rounds-ran-out": "text-warning-foreground",
  "changed-since": "text-warning-foreground",
  "author-pushed-nothing": "text-warning-foreground",
  "waits-for-you": "text-warning-foreground",
  "checks-passed": "text-success-foreground",
  ready: "text-success-foreground",
};

const MARK: Partial<Record<Kind, Parameters<typeof DrawerMark>[0]["kind"]>> = {
  merged: "merged",
  merging: "working",
  "repairing-checks": "working",
  "resolving-conflicts": "working",
  reviewing: "working",
  "author-fixing": "working",
  testing: "working",
  conflicts: "conflicts",
  stopped: "attention",
  "checks-passed": "ready",
  "waits-for-you": "waiting",
  ready: "ready",
};

const DRAWING: Partial<Record<Kind, BranchDrawingState>> = {
  conflicts: "conflicts",
  "resolving-conflicts": "resolving",
  "checks-passed": "ready",
  "waits-for-you": "ready",
  ready: "ready",
  merging: "merging",
  merged: "merged",
};

function StateText(props: {
  readonly state: PullRequestDrawerState;
  readonly loop: O8ReviewLoop | null;
  readonly baseBranch: string | null;
  readonly conflictCount: number | null;
}) {
  const gt = useGT();
  const { state, loop, baseBranch, conflictCount } = props;
  const merge = useMergeStageText(
    state.kind === "merging" ? state : { stage: "going-in", position: null },
  );
  const text = (): ReactNode => {
    switch (state.kind) {
      case "merged":
        if (state.onItsOwn) return gt`Merged on its own`;
        return baseBranch === null ? gt`Merged` : gt`Merged into ${{ base: baseBranch }}`;
      case "merging":
        return merge;
      case "stopped":
        return gt`Stopped`;
      case "repairing-checks":
        return state.checks.length === 1
          ? gt`Fixing ${{ check: state.checks[0]! }}`
          : gt`${plural(
              { count: state.checks.length },
              {
                one: part`Fixing ${{ count: state.checks.length }} check`,
                other: part`Fixing ${{ count: state.checks.length }} checks`,
              },
            )}`;
      case "resolving-conflicts":
        return gt`Resolving conflicts`;
      case "reviewing":
      case "author-fixing":
      case "changed-since":
      case "changes-needed":
      case "rounds-ran-out":
      case "author-pushed-nothing":
        return loop === null ? null : <ReviewHeadline loop={loop} />;
      case "testing":
        return gt`Testing before it merges`;
      case "conflicts":
        return conflictCount === null
          ? baseBranch === null
            ? gt`Has conflicts`
            : gt`Conflicts with ${{ base: baseBranch }}`
          : gt`${plural(
              { count: conflictCount },
              {
                one: part`${{ count: conflictCount }} conflict`,
                other: part`${{ count: conflictCount }} conflicts`,
              },
            )}`;
      case "check-failed": {
        const [first] = state.checks;
        if (state.checks.length !== 1 || first === undefined) {
          return gt`${plural(
            { count: state.checks.length },
            {
              one: part`${{ count: state.checks.length }} check failed`,
              other: part`${{ count: state.checks.length }} checks failed`,
            },
          )}`;
        }
        return first.status === "cancelled"
          ? gt`${{ check: first.name }} was cancelled`
          : gt`${{ check: first.name }} failed`;
      }
      case "checks":
        return gt`Checks ${{ done: state.done }}/${{ total: state.total }}`;
      case "waits-for-checks":
        return gt`Merges when its checks pass`;
      case "checks-passed":
        return gt`All checks passed`;
      case "waits-for-you":
        return gt`Waits for you`;
      case "ready":
        return loop === null ? gt`Ready to merge` : <ReviewHeadline loop={loop} />;
      case "draft":
        return gt({ context: "pull request state" })`Draft`;
      case "open":
        return gt({ context: "pull request state" })`Open`;
    }
  };
  return (
    <span
      key={state.kind}
      dir="auto"
      className={cn(
        "min-w-0 truncate tabular-nums transition-opacity duration-160 ease-out motion-reduce:transition-none starting:opacity-0",
        TONE[state.kind] ?? "text-muted-foreground",
      )}
    >
      {text()}
    </span>
  );
}

/** Merge for a pull request no review loop owns: the panel's rules, asked twice in place. */
function MergeButton(props: {
  readonly environmentId: EnvironmentId;
  readonly reference: PullRequestRef;
  readonly detail: PullRequestDetail;
  readonly onMerge: () => void;
}) {
  const gt = useGT();
  const { environmentId, reference, detail, onMerge } = props;
  const stack = usePullRequestStack(
    environmentId,
    detail.capabilities.stacks === true ? reference : null,
  );
  const mayMerge =
    detail.unresolvedThreadsBlockMerge !== true &&
    canPerformPullRequestAction(detail, "merge") &&
    allowsSinglePullRequestMerge({
      supportsStackActions:
        detail.capabilities.stacks === true && detail.capabilities.stackActions === true,
      hasStack: stack.data !== null,
      stackPending: !stack.isFresh,
      stackError: stack.error,
    });
  if (!mayMerge) return null;
  return (
    <HoldButton
      key={detail.headSha}
      size="xs"
      label={gt`Hold to merge`}
      question={`${gt`Merge #${{ number: reference.number }} into ${{ repository: reference.repository }}?`}\n${gt`It goes in right away.`}`}
      onHeld={onMerge}
    />
  );
}

function Drawer(props: {
  readonly threadRef: ScopedThreadRef;
  readonly reference: PullRequestRef;
  readonly url: string;
  readonly loop: O8ReviewLoop | null;
  /** Where a hand-off is written; null in a chat that does not hold the branch. */
  readonly composerTarget: ScopedThreadRef | DraftId | null;
  readonly onDismiss: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const bodyId = useId();
  const { threadRef, reference, loop, composerTarget } = props;
  const { environmentId } = threadRef;
  const [open, setOpen] = useState(false);
  // Kept after the first opening, so closing has something to slide away.
  const [opened, setOpened] = useState(false);

  const { detail, activity, detailQuery } = usePullRequestDetail(environmentId, reference, null, {
    loadActivity: open,
  });
  const current = currentPullRequestDetail(detail, loop);
  const loopStamp = loop === null ? null : `${loop.status}:${loop.headSha}`;
  const { refresh: refreshDetail } = detailQuery;
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- the loop hears of a push or a merge first; asks the host again so the checks shown are that commit's
  useEffect(() => {
    if (loopStamp !== null) refreshDetail();
  }, [loopStamp, refreshDetail]);

  const merge = usePullRequestActionRunner({
    environmentId,
    reference,
    headSha: detail?.headSha,
    terminology: sourceControlClients.get(detail?.provider).changeRequest,
    onSuccess: refreshDetail,
  });
  const lastMethod = useUiStateStore((store) => store.pullRequestMergeMethod);
  const projectMethod = usePullRequestDefaultMergeMethodResolver(
    environmentId,
    reference.projectId,
  );

  const state = resolvePullRequestDrawerState({
    loop,
    detail: current,
    mergePending: merge.pendingAction === "merge",
  });
  // A thread opened after the fact has nothing to watch; one that watched it land keeps the news.
  const [arrivedMerged] = useState(state.kind === "merged");

  const resolving = state.kind === "resolving-conflicts";
  const conflicting = state.kind === "conflicts" || resolving;
  const conflicts = useEnvironmentQuery(
    conflicting && detail?.headSha !== undefined
      ? pullRequestEnvironment.conflicts({
          environmentId,
          input: {
            ...reference,
            headSha: detail.headSha,
            baseBranch: detail.baseBranch,
            ...(loop?.reviewOnly === true
              ? {}
              : { threadId: loop?.authorThreadId ?? threadRef.threadId }),
          },
        })
      : null,
    m,
  );
  const { refresh: refreshConflicts } = conflicts;
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- polls the resolving agent's checkout, which announces nothing, only while someone looks
  useEffect(() => {
    if (!open || !resolving) return;
    const timer = window.setInterval(refreshConflicts, RESOLVING_POLL_MS);
    return () => window.clearInterval(timer);
  }, [open, resolving, refreshConflicts]);
  const files = conflicts.data?.files ?? [];
  const conflictCount =
    files.length === 0 ? null : files.reduce((sum, file) => sum + file.count, 0);

  if (detail?.state === "closed" || loop?.status === "closed") return null;
  if (loop === null && detail === null) return null;
  // The reviewer's own chat keeps its result; the author's lists merged work in the thread's panel.
  if (arrivedMerged && loop?.reviewerThreadId !== threadRef.threadId) return null;

  const number = reference.number;
  const openPanel = () =>
    useRightPanelStore.getState().openPullRequest(threadRef, {
      projectId: reference.projectId,
      repository: reference.repository,
      number: reference.number,
      url: props.url,
      ...(reference.host === undefined ? {} : { host: reference.host }),
    });
  const handOff = (task: PullRequestThreadTask) => {
    if (composerTarget === null) return;
    writeHandoffToComposer(composerTarget, task);
    toastManager.add({
      type: "success",
      title: gt`Added to the composer`,
      description: gt`The task is in the composer. Read it over, then send.`,
    });
  };
  const mergeNow = () => {
    if (detail === null) return;
    void merge.perform(
      "merge",
      resolvePullRequestMergeMethod(
        allowedPullRequestMergeMethods(detail),
        null,
        projectMethod(),
        lastMethod,
      ),
    );
  };

  const commits = activity?.commits ?? [];
  const lastCommit = commits.at(-1);
  const baseMerged =
    detail !== null &&
    lastCommit !== undefined &&
    isBaseMergeCommit(lastCommit.messageHeadline, detail.baseBranch);
  const drawing = DRAWING[state.kind] ?? (baseMerged ? "open" : null);
  const headline =
    commits.find((commit) => commit.oid === current?.headSha)?.messageHeadline ?? null;

  const action = (): ReactNode => {
    // While a loop still acts by itself, a second pair of hands would push over its author.
    if (loop !== null && loop.status !== "awaiting-approval") return null;
    if (loop?.mergesItself === true) return null;
    switch (state.kind) {
      case "conflicts":
        return detail === null || composerTarget === null ? null : (
          <Button
            size="xs"
            variant="outline"
            onClick={() =>
              handOff({ prompt: buildResolveConflictsPrompt({ ...detail, inThisThread: true }) })
            }
          >
            {gt`Resolve conflicts`}
          </Button>
        );
      case "check-failed": {
        const [check] = state.checks;
        return detail === null || composerTarget === null || check === undefined ? null : (
          <Button
            size="xs"
            variant="outline"
            onClick={() =>
              handOff(
                buildFixFindingHandoff({
                  ...detail,
                  finding: { kind: "check", check },
                  inThisThread: true,
                }),
              )
            }
          >
            {gt`Fix`}
          </Button>
        );
      }
      case "ready":
      case "waits-for-you":
      case "checks-passed":
        return loop !== null ? (
          <LoopMergeButton environmentId={environmentId} loop={loop} />
        ) : detail === null ? null : (
          <MergeButton
            environmentId={environmentId}
            reference={reference}
            detail={detail}
            onMerge={mergeNow}
          />
        );
      default:
        return null;
    }
  };

  const shownAction = action();

  return (
    <div
      data-slot="o8-pull-request-drawer"
      className={cn(
        "relative mx-auto -mb-px h-9 w-[calc(100%-2*var(--chat-composer-drawer-inset))] text-xs/4 [--chat-composer-drawer-inset:1.375rem]",
        // An open drawer covers the ones stacked with it.
        open && "z-1",
      )}
    >
      {/* Clipped only at the bottom, where the composer starts: the shadow keeps its sides. */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 overflow-y-clip pt-6">
        <ComposerBanner.Surface
          flush
          aria-label={gt`Pull request`}
          role="region"
          className={cn(
            "@container pointer-events-auto transition-transform motion-reduce:transition-none",
            open
              ? "duration-280 ease-drawer"
              : "translate-y-[calc(100%-(--spacing(9)))] duration-200 ease-drawer",
            // Stacked under another drawer, its top joins that one's bottom.
            !open &&
              "[[data-slot=o8-pull-request-drawer]+div_&]:before:rounded-t-none [[data-slot=o8-pull-request-drawer]+div_&]:before:border-t-0",
          )}
        >
          <div className="relative flex h-9 items-center gap-2 ps-4 pe-2">
            <button
              type="button"
              aria-expanded={open}
              aria-controls={bodyId}
              aria-label={open ? gt`Hide details` : gt`Show details`}
              className="absolute inset-0 cursor-pointer rounded-t-2xl outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
              onClick={() => {
                setOpen(!open);
                setOpened(true);
              }}
            />
            <DrawerMark
              // The checks run beside a review, so the ring keeps telling theirs until they end.
              kind={
                state.kind === "reviewing" &&
                current?.checks.some((check) => check.status === "pending") === true
                  ? "checks"
                  : (MARK[state.kind] ?? "checks")
              }
              checks={current?.checks ?? []}
            />
            <SharedTooltipTrigger
              label={detail?.title ?? loop?.title ?? ""}
              render={
                <button
                  type="button"
                  className="relative cursor-pointer font-medium text-foreground tabular-nums underline-offset-2 hover:underline"
                  onClick={openPanel}
                />
              }
            >
              #{number}
            </SharedTooltipTrigger>
            <StateText
              state={state}
              loop={loop}
              baseBranch={detail?.baseBranch ?? null}
              conflictCount={conflictCount}
            />
            <span
              dir="auto"
              // The open drawer says it in full. Faded, it stacks above the toggle and would take its clicks.
              aria-hidden={open}
              className={cn(
                "pointer-events-none min-w-0 flex-1 truncate font-light text-muted-foreground transition-opacity duration-160 ease-out motion-reduce:transition-none",
                open && "opacity-0",
              )}
            >
              {state.kind === "waits-for-you" ? state.reason : null}
            </span>
            <ChevronDownIcon
              aria-hidden
              className={cn(
                "size-3.5 shrink-0 text-muted-foreground transition-transform duration-200 ease-out motion-reduce:transition-none",
                open ? null : "rotate-180",
              )}
            />
            <span className="relative flex shrink-0 items-center empty:hidden">{shownAction}</span>
            {loop?.status === "failed" ? (
              <span className="relative">
                <DismissReview environmentId={environmentId} loop={loop} />
              </span>
            ) : state.kind === "merged" ? (
              <Button
                size="icon-xs"
                variant="ghost-muted"
                aria-label={gt`Dismiss`}
                className="relative"
                onClick={props.onDismiss}
              >
                <XIcon />
              </Button>
            ) : null}
          </div>
          {opened ? (
            <div id={bodyId} inert={!open}>
              <ScrollArea
                scrollFade
                className="h-auto max-h-[clamp(8rem,min(100dvh-18rem,100cqh-17rem),34rem)]"
              >
                <div className="pt-1">
                  <AnimatedHeight>
                    {drawing === null || detail === null ? null : (
                      <section className="px-2 pb-3">
                        <BranchDrawing
                          state={drawing}
                          headBranch={detail.headBranch}
                          baseBranch={detail.baseBranch}
                          commits={activity === null ? null : commits.length}
                          behindBy={detail.behindBy}
                          baseMerged={baseMerged}
                        />
                        {!conflicting || files.length === 0 ? null : (
                          <ConflictFiles
                            files={files}
                            onOpenFile={
                              loop?.reviewOnly === true
                                ? null
                                : (path) =>
                                    useRightPanelStore
                                      .getState()
                                      .openFile(threadRef, path, undefined)
                            }
                          />
                        )}
                      </section>
                    )}
                  </AnimatedHeight>
                  {current === null || current.checks.length === 0 ? null : (
                    <CheckRows
                      environmentId={environmentId}
                      reference={reference}
                      headSha={current.headSha}
                      headline={headline}
                      checks={current.checks}
                      active={open}
                    />
                  )}
                  {loop === null ? null : (
                    <AnimatedHeight>
                      <ReviewRounds
                        environmentId={environmentId}
                        loop={loop}
                        links={threadReviewLinks(threadRef, loop)}
                      />
                    </AnimatedHeight>
                  )}
                </div>
              </ScrollArea>
              {loop === null ? null : (
                <AnimatedHeight>
                  <LoopAnswer
                    environmentId={environmentId}
                    loop={loop}
                    passedMergesElsewhere={shownAction !== null}
                  />
                </AnimatedHeight>
              )}
            </div>
          ) : null}
        </ComposerBanner.Surface>
      </div>
    </div>
  );
}

function LoopMergeButton(props: {
  readonly environmentId: EnvironmentId;
  readonly loop: O8ReviewLoop;
}) {
  const gt = useGT();
  const actions = useReviewActions(props.environmentId, props.loop);
  return (
    <HoldButton
      key={props.loop.headSha}
      size="xs"
      label={gt`Hold to merge`}
      question={actions.mergeQuestion}
      disabled={!actions.canApprove}
      onHeld={() => void actions.approve({ confirmed: true })}
    />
  );
}

function LoopAnswer(props: {
  readonly environmentId: EnvironmentId;
  readonly loop: O8ReviewLoop;
  readonly passedMergesElsewhere: boolean;
}) {
  const actions = useReviewActions(props.environmentId, props.loop);
  return (
    <ReviewAnswer
      loop={props.loop}
      actions={actions}
      passedMergesElsewhere={props.passedMergesElsewhere}
    />
  );
}

const sameRepository = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/**
 * One drawer per pull request of the chat. The idea is Phil Pitus's (@pitus_), no code was copied:
 * https://x.com/pitus_/status/2117270206464631028 and https://x.com/pitus_/status/2111887566907802073
 */
export function PullRequestDrawers(props: {
  readonly threadRef: ScopedThreadRef | null;
  readonly linkedPullRequest: ThreadLinkedPullRequest | null;
  /** The linked pull request's last known state, so a chat about finished work asks the host nothing. */
  readonly linkedState: "open" | "closed" | "merged" | null;
  readonly composerTarget: ScopedThreadRef | DraftId;
}) {
  const m = useMessages();
  const { threadRef, linkedPullRequest: linked } = props;
  const dismissedFailures = useAtomValue(dismissedO8ReviewsAtom);
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(() => new Set());
  const [watchedKey, setWatchedKey] = useState<string | null>(null);
  const reviews = useEnvironmentQuery(
    threadRef === null
      ? null
      : o8ReviewLoop.live({
          environmentId: threadRef.environmentId,
          input: { threadId: threadRef.threadId },
        }),
    m,
  );

  const linkedReference =
    linked === null
      ? null
      : internPullRequestReference(pullRequestPanelReference(withPullRequestUrlHost(linked)));
  const linkedKey =
    linkedReference === null || threadRef === null
      ? null
      : `${threadRef.threadId}:${pullRequestRefKey(linkedReference)}`;
  const linkedIsOpen = props.linkedState === null || props.linkedState === "open";
  if (linkedIsOpen && linkedKey !== null && watchedKey !== linkedKey) setWatchedKey(linkedKey);

  if (threadRef === null) return null;
  const loops = (reviews.data?.loops ?? []).filter(
    (loop) =>
      (loop.authorThreadId === threadRef.threadId ||
        loop.reviewerThreadId === threadRef.threadId) &&
      loop.status !== "closed" &&
      !isO8ReviewDismissed(dismissedFailures, loop),
  );
  // Until the loops are read, a linked pull request might still turn out to have one.
  const showsLinked =
    linkedReference !== null &&
    reviews.data !== null &&
    (linkedIsOpen || watchedKey === linkedKey) &&
    !reviews.data.loops.some(
      (loop) =>
        loop.number === linkedReference.number &&
        sameRepository(loop.repository, linkedReference.repository) &&
        loop.authorThreadId === threadRef.threadId,
    );

  const drawers = [
    ...loops.map((loop) => ({
      key: `${threadRef.threadId}:${loop.id}`,
      reference: internPullRequestReference(pullRequestPanelReference(loop)),
      url: loop.url,
      loop,
      // The reviewer's checkout is not the branch's; only the author's chat can take a fix.
      composerTarget: loop.authorThreadId === threadRef.threadId ? props.composerTarget : null,
    })),
    ...(showsLinked && linked !== null && linkedKey !== null
      ? [
          {
            key: linkedKey,
            reference: linkedReference,
            url: linked.url,
            loop: null,
            composerTarget: props.composerTarget,
          },
        ]
      : []),
  ].filter(({ key }) => !dismissed.has(key));

  return drawers.map(({ key, ...drawer }) => (
    <Drawer
      key={key}
      threadRef={threadRef}
      {...drawer}
      onDismiss={() => setDismissed((keys) => new Set(keys).add(key))}
    />
  ));
}
