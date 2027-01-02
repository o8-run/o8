/**
 * oper8's review loop. Another model reviews a pull request, its author's thread fixes it, and
 * the owner approves the reviewed commit. Only a project they switched to it merges what passes
 * without them. A pull request the owner picked by hand has no author here, so each of its rounds
 * goes straight to the owner.
 */
import {
  CommandId,
  MessageId,
  type ProjectId,
  type RunId,
  ThreadId,
} from "@oper8/contracts/baseSchemas";
import {
  O8_REVIEW_LOOP_DEFAULT_MAX_ROUNDS,
  type O8ReviewLoop,
  type O8ReviewLoopAnswerRuleInput,
  type O8ReviewLoopApproveInput,
  O8ReviewLoopError,
  type O8ReviewFinding,
  type O8ReviewLoopPendingTurn,
  type O8ReviewLoopReviewInput,
  type O8ReviewLoopLeaveQueueInput,
  type O8ReviewLoopPutAwayInput,
  type O8ReviewLoopSendBackInput,
  type O8ReviewLoopSetProjectInput,
  type O8ReviewLoopState,
  type O8ReviewPictures,
  type O8ReviewProjectSettings,
  type O8ReviewRepair,
  type O8ReviewRound,
  type O8ReviewTest,
  o8ReviewPicturesNow,
  o8ReviewRepairNow,
} from "@oper8/contracts/o8ReviewLoop";
import type { ModelSelection } from "@oper8/contracts/modelSelection";
import type { PullRequestDetail } from "@oper8/contracts/pullRequest";
import type {
  OrchestrationV2AppThread,
  OrchestrationV2Run,
} from "@oper8/contracts/orchestrationV2";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import * as ThreadLaunch from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as PullRequestService from "../pullRequest/PullRequestService.ts";
import { forkParked } from "../serverActivation.ts";
import {
  normalizeThreadPullRequestKey,
  visibleThreadPullRequests,
} from "../sourceControl/threadPullRequests.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as CombinedTest from "./CombinedTest.ts";
import { areasHeld, onlyDocuments, readNameStatus } from "./heldAreas.ts";
import { packagesHeld } from "./newPackages.ts";
import {
  decodePicturesOutput,
  isOnAPage,
  PICTURES_OUTPUT_SCHEMA,
  picturesPrompt,
  picturesTurnKeyOf,
} from "./pictureRules.ts";
import { readChange } from "./pullRequestChange.ts";
import {
  asksOf,
  decodeFixOutput,
  decodeRepairOutput,
  breaksOf,
  decodeReviewOutput,
  describe,
  FIX_OUTPUT_SCHEMA,
  fixPrompt,
  hasGreenTest,
  isSameCommit,
  mayJudgeDeclines,
  loopIdOf,
  mayRepair,
  mayRunItsCode,
  nextAfterReview,
  NOTHING_TESTED,
  ownerNeededFor,
  failedSuffix,
  pickReviewerModel,
  readyToMergeItself,
  REPAIR_OUTPUT_SCHEMA,
  type RepairNeed,
  repairPrompt,
  repairTurnKeyOf,
  REVIEWER_THREAD_PREFIX,
  reviewerThreadIdOf,
  reviewOutputSchema,
  reviewPrompt,
  ruleFileOf,
  testSays,
  wasRetargeted,
  turnKeyOf,
  withoutMadeUpRules,
} from "./reviewLoopRules.ts";
import { makeReviewLoopStore } from "./reviewLoopStore.ts";
import * as ReviewPictures from "./ReviewPictures.ts";
import { makeRuleOffers } from "./RuleOffers.ts";

const WAIT_SLICE_MS = 10 * 60_000;
/** How long a turn that ended without its result is given to submit one from a later turn. */
const OWED_OUTPUT_WAIT_MS = 10 * 60_000;
/** How often every pull request that waits for the owner is read again from its host. */
const WAITING_CHECK_EVERY = "10 minutes";
/** How often a passed pull request whose checks still run, or that merges on its own, is read. */
const PASSED_CHECK_EVERY = "1 minute";
/** Right after a merge the host may still answer from before it, which looks like a merge called off. */
const HOST_SETTLES_MS = 30_000;
/** What a host says of its queue lags a moment behind a change to it. */
const QUEUE_SETTLES = "5 seconds";
/** How long the reviewer's turn may take over pictures, waiting in its chat included. */
const PICTURES_TIME_LIMIT = "30 minutes";
/** The newest messages of the author's chat that are looked through for what was asked. */
const ASK_MESSAGE_LIMIT = 60;
/** Where a project keeps its rules when a finding names no file, or the wrong one. */
const RULE_FILES = ["AGENTS.md", "CLAUDE.md"];
/** How long an asked-for review may take to open its thread before the owner is told. */
const REVIEWER_THREAD_WAIT = "1 minute";

export class ReviewLoopService extends Context.Service<
  ReviewLoopService,
  {
    readonly subscribe: Stream.Stream<O8ReviewLoopState>;
    readonly setProject: (
      input: O8ReviewLoopSetProjectInput,
    ) => Effect.Effect<O8ReviewProjectSettings, O8ReviewLoopError>;
    /** Reviews a pull request the owner picked; returns once the reviewer's thread is open. */
    readonly review: (
      input: O8ReviewLoopReviewInput,
    ) => Effect.Effect<O8ReviewLoop, O8ReviewLoopError>;
    readonly approve: (
      input: O8ReviewLoopApproveInput,
    ) => Effect.Effect<O8ReviewLoop, O8ReviewLoopError>;
    readonly sendBack: (
      input: O8ReviewLoopSendBackInput,
    ) => Effect.Effect<O8ReviewLoop, O8ReviewLoopError>;
    /** Takes a stopped review off the owner's lists on every device, until it runs again. */
    readonly putAway: (
      input: O8ReviewLoopPutAwayInput,
    ) => Effect.Effect<O8ReviewLoop, O8ReviewLoopError>;
    /** Takes a merge back that its host has not done yet, so it is the owner's move again. */
    readonly leaveQueue: (
      input: O8ReviewLoopLeaveQueueInput,
    ) => Effect.Effect<O8ReviewLoop, O8ReviewLoopError>;
    /** Adds an offered rule to the project's rule file through a pull request, or turns it down. */
    readonly answerRule: (
      input: O8ReviewLoopAnswerRuleInput,
    ) => Effect.Effect<void, O8ReviewLoopError>;
  }
>()("oper8/o8ReviewLoop/ReviewLoopService") {}

const refuse = (message: string) => new O8ReviewLoopError({ message });

/** Whether it became someone else's move, or waits for another reason than before. */
const hasMoved = (before: O8ReviewLoop, after: O8ReviewLoop) =>
  before.status !== after.status ||
  before.readyReason !== after.readyReason ||
  (before.mergesItself === true) !== (after.mergesItself === true);

const isHeadMoved = (cause: unknown) => /The head is now/.test(describe(cause));

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const engine = yield* Orchestrator.OrchestratorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const launches = yield* ThreadLaunch.ThreadLaunchService;
  const pullRequests = yield* PullRequestService.PullRequestService;
  const providers = yield* ProviderRegistry.ProviderRegistry;
  const git = yield* GitVcsDriver.GitVcsDriver;
  const runner = yield* ProcessRunner.ProcessRunner;
  const combinedTest = yield* CombinedTest.CombinedTest;
  const pictures = yield* ReviewPictures.ReviewPictures;
  const store = yield* makeReviewLoopStore(config.stateDir);
  const drivers = yield* FiberMap.make<string>();
  /** Passed pull requests whose checks were still running at the last look. */
  const checksRunning = new Set<string>();
  /** Beside the drivers, so nothing the loop has to do waits for a picture. */
  const cameras = yield* FiberMap.make<string>();
  /** Each has two copies of an app running, so they are taken one pull request at a time. */
  const camera = Semaphore.makeUnsafe(1);
  /** Commits that were looked into and change nothing a browser shows. */
  const nothingToSee = new Set<string>();
  /** When the host last changed a pull request that waits, by its link: a push shows there first. */
  const linkSeenAt = new Map<string, string>();
  /** Projects with a pull request on its last steps to a merge. */
  const finishing = new Set<ProjectId>();

  const now = DateTime.now.pipe(Effect.map(DateTime.formatIso));

  const projectOf = (state: O8ReviewLoopState, projectId: ProjectId): O8ReviewProjectSettings =>
    state.projects.find((project) => project.projectId === projectId) ?? {
      projectId,
      enabled: false,
      enabledAt: null,
      reviewerModel: null,
      maxRounds: O8_REVIEW_LOOP_DEFAULT_MAX_ROUNDS,
    };

  const mergesOnItsOwn = (state: O8ReviewLoopState, projectId: ProjectId) => {
    const { enabled, autoMerge } = projectOf(state, projectId);
    return enabled && autoMerge === true;
  };
  const ruleOffers = yield* makeRuleOffers(store, mergesOnItsOwn);

  const loopOf = (loopId: string) =>
    store.get.pipe(Effect.map((state) => state.loops.find((loop) => loop.id === loopId)));

  /** Replaces the loop with `change(loop)`; a loop that is gone stays gone. */
  const updateLoop = (loopId: string, change: (loop: O8ReviewLoop) => Partial<O8ReviewLoop>) =>
    Effect.flatMap(now, (updatedAt) =>
      store.modify((state) => {
        const current = state.loops.find((loop) => loop.id === loopId);
        if (current === undefined) return Effect.succeed([undefined, state] as const);
        const changed: O8ReviewLoop = { ...current, updatedAt, ...change(current) };
        const next = hasMoved(current, changed)
          ? { ...changed, statusSince: updatedAt, putAway: false, newerSha: undefined }
          : changed;
        return Effect.succeed([
          next,
          { ...state, loops: state.loops.map((loop) => (loop.id === loopId ? next : loop)) },
        ] as const);
      }),
    );

  /** Leaves the time of the review alone: the owner waits since it passed, not since a picture. */
  const updatePictures = (
    loopId: string,
    change: (current: O8ReviewPictures | undefined) => O8ReviewPictures | undefined,
  ) =>
    updateLoop(loopId, ({ pictures: current, updatedAt }) => ({
      pictures: change(current),
      updatedAt,
    }));

  const updateRound = (
    loopId: string,
    round: number,
    change: (round: O8ReviewRound) => Partial<O8ReviewRound>,
    loopChange: Partial<O8ReviewLoop> = {},
  ) =>
    updateLoop(loopId, (loop) => ({
      ...loopChange,
      rounds: loop.rounds.map((candidate) =>
        candidate.round === round ? { ...candidate, ...change(candidate) } : candidate,
      ),
    }));

  const refOf = (loop: O8ReviewLoop) => ({
    projectId: loop.projectId,
    host: loop.host,
    repository: loop.repository,
    number: loop.number,
  });

  /** Moves a finished reviewer thread out of Active; sending it another round unsettles it automatically. */
  const settleReviewer = (
    threadId: ThreadId | null,
    key: string,
    options?: { readonly respectActiveOverride?: boolean },
  ) =>
    threadId === null
      ? Effect.void
      : Effect.gen(function* () {
          const shell = yield* threads.getThreadShell(threadId);
          if (
            shell === null ||
            shell.deletedAt != null ||
            shell.archivedAt != null ||
            shell.pinnedAt != null ||
            shell.settledOverride === "settled" ||
            (options?.respectActiveOverride === true && shell.settledOverride === "active")
          ) {
            return;
          }
          yield* threads.closeThread({
            action: "settle",
            commandId: CommandId.make(key),
            threadId,
            byOwnAgent: true,
          });
        }).pipe(
          Effect.catchCause((cause) =>
            Cause.hasInterruptsOnly(cause)
              ? Effect.void
              : Effect.logWarning("oper8 review loop could not settle reviewer thread", {
                  threadId,
                  cause,
                }),
          ),
        );

  /** The pull request as the host sees it now; a merged or closed one ends the loop. */
  const readOpen = Effect.fn("O8ReviewLoop.readOpen")(function* (loop: O8ReviewLoop) {
    const detail = yield* pullRequests.detail(refOf(loop));
    if (detail.state === "open") return Option.some(detail);
    yield* updateLoop(loop.id, () => ({
      status: detail.state === "merged" ? "merged" : "closed",
      waitsForHost: false,
      mergeQueue: undefined,
      pending: null,
      ...(detail.state === "merged" && detail.headSha !== undefined
        ? { mergedSha: detail.headSha }
        : {}),
    }));
    yield* settleReviewer(
      loop.reviewerThreadId,
      `${REVIEWER_THREAD_PREFIX}${loop.id}:closed:${detail.state}`,
    );
    return Option.none<typeof detail>();
  });

  /** Tells the owner when a pull request that waits for them moved on since its review. */
  const noteNewer = Effect.fn("O8ReviewLoop.noteNewer")(function* (
    loop: O8ReviewLoop,
    { headSha }: Pick<PullRequestDetail, "headSha">,
  ) {
    if (headSha === undefined || loop.headSha === null) return;
    const newerSha = isSameCommit(headSha, loop.headSha) ? undefined : headSha;
    if (newerSha === loop.newerSha) return;
    yield* updateLoop(loop.id, (current) => ({
      updatedAt: current.updatedAt,
      ...(current.status === "awaiting-approval" && current.headSha === loop.headSha
        ? { newerSha }
        : {}),
    }));
  });

  const readOpenHead = Effect.fn("O8ReviewLoop.readOpenHead")(function* (loop: O8ReviewLoop) {
    const open = yield* readOpen(loop);
    if (Option.isNone(open)) return Option.none<string>();
    const detail = open.value;
    if (detail.headSha === undefined) {
      return yield* refuse("The host did not report the pull request's head commit.");
    }
    yield* updateLoop(loop.id, () => ({
      // A chat links a pull request it only checked out too: that does not make the code ours.
      ...(mayRunItsCode(detail) ? {} : { reviewOnly: true }),
      title: detail.title,
      baseBranch: detail.baseBranch,
      changes: {
        additions: detail.additions,
        deletions: detail.deletions,
        changedFiles: detail.changedFiles,
      },
    }));
    return Option.some(detail.headSha);
  });

  /** Waits for a turn to end, and for the result it owes if it ended without one. */
  const awaitTurn = Effect.fn("O8ReviewLoop.awaitTurn")(function* (
    projectId: ProjectId,
    turn: O8ReviewLoopPendingTurn,
  ) {
    const input = {
      projectId,
      threadId: turn.threadId,
      runId: turn.runId as RunId,
      timeoutMs: WAIT_SLICE_MS,
    };
    let run: OrchestrationV2Run | null = null;
    while (run === null) {
      const waited = yield* threads.waitForThread(input);
      if (!waited.timedOut && waited.run !== null) run = waited.run;
    }
    if (run.status === "completed" && run.outputSchema !== undefined && run.output === undefined) {
      const owed = yield* threads.waitForThread({
        ...input,
        untilOutput: true,
        timeoutMs: OWED_OUTPUT_WAIT_MS,
      });
      if (owed.run !== null) run = owed.run;
    }
    return run;
  });

  const isThreadOpen = (threadId: ThreadId) =>
    threads
      .getThreadShell(threadId)
      .pipe(
        Effect.map(
          (shell) => shell !== null && shell.deletedAt == null && shell.archivedAt == null,
        ),
      );

  const reviewerFor = Effect.fn("O8ReviewLoop.reviewerFor")(function* (
    loop: O8ReviewLoop,
    author: ModelSelection | null,
  ) {
    const settings = projectOf(yield* store.get, loop.projectId);
    const available = yield* providers.getProviders;
    return pickReviewerModel(settings.reviewerModel, author, available, loop.failedReviewers);
  });

  /** Hands an unfinished review to another model; false when there is none, or the owner chose it. */
  const replaceReviewer = Effect.fn("O8ReviewLoop.replaceReviewer")(function* (
    loop: O8ReviewLoop,
    turn: O8ReviewLoopPendingTurn,
  ) {
    if (loop.reviewerModel === null) return false;
    const failedReviewers = [...(loop.failedReviewers ?? []), loop.reviewerModel.instanceId];
    const author =
      loop.reviewOnly === true ? null : yield* threads.getThreadShell(loop.authorThreadId);
    if (author === null && loop.reviewOnly !== true) return false;
    const next = yield* reviewerFor({ ...loop, failedReviewers }, author?.modelSelection ?? null);
    if (next === null || failedReviewers.includes(next.instanceId)) return false;
    yield* updateLoop(loop.id, () => ({
      failedReviewers,
      reviewerThreadId: null,
      reviewerModel: null,
      pending: null,
    }));
    yield* settleReviewer(turn.threadId, `${turn.runId}:replaced`);
    return true;
  });

  /** What the author's chat was asked for, or all that came after `since`. */
  const readAsks = Effect.fn("O8ReviewLoop.readAsks")(function* (
    loop: O8ReviewLoop,
    since: string | null,
  ) {
    if (loop.reviewOnly === true) return [];
    const { messages } = yield* projections.getThreadRecords(loop.authorThreadId, ["messages"], {
      messageRoles: ["user"],
      recentMessageLimit: ASK_MESSAGE_LIMIT,
    });
    return asksOf(messages, since);
  });

  /** Keeps a quoted rule only when the project, as it stands without this change, says it. */
  const checkRules = Effect.fn("O8ReviewLoop.checkRules")(function* (
    loop: O8ReviewLoop,
    findings: ReadonlyArray<O8ReviewFinding>,
  ) {
    const named = findings.flatMap(({ rule }) => (rule === undefined ? [] : [rule.source]));
    if (named.length === 0) return findings;
    const { workspaceRoot, baseBranch } = yield* pullRequests.detail(refOf(loop));
    const read = (args: ReadonlyArray<string>) =>
      git
        .execute({
          operation: "o8ReviewLoop.checkRules",
          cwd: workspaceRoot,
          args,
          allowNonZeroExit: true,
        })
        .pipe(Effect.map((result) => (result.exitCode === 0 ? result.stdout : null)));
    let base: string | null = null;
    for (const ref of [`refs/remotes/origin/${baseBranch}`, `refs/heads/${baseBranch}`]) {
      if (base === null) base = yield* read(["rev-parse", "--verify", "--quiet", ref]);
    }
    if (base === null) return findings;
    const files = new Map<string, string>();
    for (const file of new Set([
      ...named.flatMap((source) => ruleFileOf(source) ?? []),
      ...RULE_FILES,
    ])) {
      const text = yield* read(["show", `${base.trim()}:${file}`]);
      if (text !== null) files.set(file, text);
    }
    return withoutMadeUpRules(findings, files);
  });

  const startReviewTurn = Effect.fn("O8ReviewLoop.startReviewTurn")(function* (
    loop: O8ReviewLoop,
    round: O8ReviewRound,
  ) {
    const settings = projectOf(yield* store.get, loop.projectId);
    // They are tried with the project's own test, and a stranger's code never runs here.
    const breaks =
      settings.testCommand != null &&
      settings.breaks !== false &&
      loop.reviewOnly !== true &&
      breaksOf(loop).length === 0;
    const key = turnKeyOf(loop, round.round, "review");
    const reviewerThreadId = loop.reviewerThreadId;
    if (reviewerThreadId !== null) {
      if (yield* isThreadOpen(reviewerThreadId)) {
        // The reviewer already saw the rest when they answered `asked` last time.
        const seen = loop.rounds.findLast(
          (candidate) => candidate.round < round.round && candidate.asked !== undefined,
        );
        const asks = yield* readAsks(loop, seen?.startedAt ?? null);
        const sent = yield* threads.sendToThread({
          projectId: loop.projectId,
          commandId: CommandId.make(key),
          threadId: reviewerThreadId,
          messageId: MessageId.make(key),
          text: reviewPrompt(loop, round, asks, breaks),
          attachments: [],
          mode: "queue",
          outputSchema: reviewOutputSchema({
            asked: asks.length > 0 || seen !== undefined,
            breaks,
          }),
          createdBy: "system",
          creationSource: "server",
        });
        return { kind: "review", threadId: reviewerThreadId, runId: sent.run.id } as const;
      }
    }
    const author =
      loop.reviewOnly === true ? null : yield* threads.getThreadShell(loop.authorThreadId);
    if (author === null && loop.reviewOnly !== true) {
      return yield* refuse("The author's thread is gone.");
    }
    const model = yield* reviewerFor(loop, author?.modelSelection ?? null);
    if (model === null) {
      return yield* refuse("No Claude, Gemini or Codex provider is ready to review.");
    }
    // A reviewer thread that was deleted or archived is replaced by one with a new id.
    const threadId = ThreadId.make(
      reviewerThreadId === null
        ? `${reviewerThreadIdOf(loop.id)}${failedSuffix(loop, "-")}`
        : `${reviewerThreadIdOf(loop.id)}-${round.round}-${loop.extraRounds}${failedSuffix(loop, "-")}`,
    );
    const messageId = MessageId.make(key);
    const asks = yield* readAsks(loop, null);
    const launched = yield* launches.launch({
      commandId: CommandId.make(key),
      threadId,
      projectId: loop.projectId,
      title: `Review #${loop.number} ${loop.title}`.slice(0, 120),
      titleRenamed: true,
      modelSelection: model,
      // The code under review may be a stranger's, so its reviewer does not get full access.
      runtimeMode: author?.runtimeMode ?? "auto",
      interactionMode: "default",
      workspaceStrategy: { type: "root" },
      initialMessage: {
        messageId,
        text: reviewPrompt(loop, round, asks, breaks),
        attachments: [],
        outputSchema: reviewOutputSchema({ asked: asks.length > 0, breaks }),
      },
      createdBy: "system",
      creationSource: "server",
    });
    const run = launched.projection.runs.find((candidate) => candidate.userMessageId === messageId);
    if (run === undefined) {
      return yield* refuse("The reviewer's thread started without a turn.");
    }
    yield* updateLoop(loop.id, () => ({
      reviewerThreadId: threadId,
      reviewerModel: model,
      ...(loop.reviewOnly === true ? { authorThreadId: threadId } : {}),
    }));
    return { kind: "review", threadId, runId: run.id } as const;
  });

  const startFixTurn = Effect.fn("O8ReviewLoop.startFixTurn")(function* (
    loop: O8ReviewLoop,
    round: O8ReviewRound,
  ) {
    const key = turnKeyOf(loop, round.round, "fix");
    const open = yield* readOpen(loop);
    if (Option.isNone(open)) return null;
    const sent = yield* threads.sendToThread({
      projectId: loop.projectId,
      commandId: CommandId.make(key),
      threadId: loop.authorThreadId,
      messageId: MessageId.make(key),
      text: fixPrompt(loop, round, open.value),
      attachments: [],
      mode: "queue",
      outputSchema: FIX_OUTPUT_SCHEMA,
      createdBy: "system",
      creationSource: "server",
    });
    return { kind: "fix", threadId: loop.authorThreadId, runId: sent.run.id } as const;
  });

  const reviewStep = Effect.fn("O8ReviewLoop.reviewStep")(function* (start: O8ReviewLoop) {
    let loop = start;
    let round = loop.rounds.at(-1);
    if (round === undefined || round.reviewedAt !== null) {
      const head = yield* readOpenHead(loop);
      if (Option.isNone(head)) return;
      const next: O8ReviewRound = {
        round: (round?.round ?? 0) + 1,
        reviewedSha: head.value,
        verdict: null,
        summary: "",
        findings: [],
        fixes: [],
        startedAt: yield* now,
        reviewedAt: null,
        fixedAt: null,
      };
      const saved = yield* updateLoop(loop.id, (current) => ({
        rounds: [...current.rounds, next],
        headSha: head.value,
      }));
      if (saved === undefined) return;
      loop = saved;
      round = next;
    }
    let turn = loop.pending?.kind === "review" ? loop.pending : null;
    if (turn === null) {
      turn = yield* startReviewTurn(loop, round);
      const saved = yield* updateLoop(loop.id, () => ({ pending: turn }));
      if (saved === undefined) return;
      loop = saved;
    }
    const run = yield* awaitTurn(loop.projectId, turn);
    const output =
      run.status === "completed" && run.output !== undefined
        ? decodeReviewOutput(run.output.value, round.round)
        : Option.none();
    if (Option.isNone(output)) {
      // A provider that is out of allowance or signed out must not stop a loop nobody watches.
      if (run.status === "failed" && (yield* replaceReviewer(loop, turn))) return;
      yield* updateLoop(loop.id, () => ({
        status: "failed",
        pending: null,
        error:
          run.status === "completed"
            ? "The reviewer ended without returning findings."
            : `The reviewer's turn ${run.status}.`,
      }));
      return;
    }
    const reviewedAt = yield* now;
    const found = {
      ...output.value,
      findings: yield* checkRules(loop, output.value.findings),
    };
    const reviewed = { ...round, ...found };
    const next = nextAfterReview(loop, reviewed);
    yield* settleReviewer(turn.threadId, `${turnKeyOf(loop, round.round, "review")}:settle`);
    const passed = next.status === "awaiting-approval" && next.readyReason === "passed";
    let ownerNeeded: string | null | undefined;
    if (passed && mergesOnItsOwn(yield* store.get, loop.projectId)) {
      const author =
        loop.reviewOnly === true ? null : yield* threads.getThreadShell(loop.authorThreadId);
      ownerNeeded = ownerNeededFor(
        loop,
        author?.modelSelection ?? null,
        found.asked,
        author?.lineage.rootThreadId,
      );
    }
    yield* updateRound(loop.id, round.round, () => ({ ...found, reviewedAt }), {
      pending: null,
      status: next.status,
      readyReason: next.status === "awaiting-approval" ? next.readyReason : null,
      headSha: round.reviewedSha,
      error: ownerNeeded ?? null,
      mergesItself: ownerNeeded === null,
      ...(next.status === "fixing" && next.extraRound ? { extraRounds: loop.extraRounds + 1 } : {}),
    });
  });

  const fixStep = Effect.fn("O8ReviewLoop.fixStep")(function* (start: O8ReviewLoop) {
    let loop = start;
    const round = loop.rounds.at(-1);
    if (round === undefined) {
      yield* updateLoop(loop.id, () => ({ status: "reviewing" }));
      return;
    }
    let turn = loop.pending?.kind === "fix" ? loop.pending : null;
    if (turn === null) {
      turn = yield* startFixTurn(loop, round);
      if (turn === null) return;
      const saved = yield* updateLoop(loop.id, () => ({ pending: turn }));
      if (saved === undefined) return;
      loop = saved;
    }
    const run = yield* awaitTurn(loop.projectId, turn);
    const fixes = run.output === undefined ? [] : decodeFixOutput(run.output.value);
    const fixedAt = yield* now;
    yield* updateRound(loop.id, round.round, () => ({ fixes, fixedAt }), { pending: null });
    yield* ruleOffers.check(loop.id);
    const head = yield* readOpenHead(loop);
    if (Option.isNone(head)) return;
    yield* updateLoop(loop.id, () =>
      isSameCommit(head.value, round.reviewedSha) && !mayJudgeDeclines(loop, { ...round, fixes })
        ? {
            status: "awaiting-approval",
            readyReason: "author-pushed-nothing",
            headSha: head.value,
          }
        : { status: "reviewing", readyReason: null },
    );
  });

  const closeRepair = (
    { repairs }: O8ReviewLoop,
    ended: Pick<O8ReviewRepair, "endedAt" | "pushed" | "how">,
  ): Pick<O8ReviewLoop, "repairs"> =>
    repairs === undefined
      ? {}
      : {
          repairs: repairs.map((repair) =>
            repair.endedAt === null ? { ...repair, ...ended } : repair,
          ),
        };

  /** The author puts right what stopped a passed pull request, and the reviewer reads the push. */
  const repairStep = Effect.fn("O8ReviewLoop.repairStep")(function* (
    start: O8ReviewLoop,
    repair: O8ReviewRepair,
  ) {
    let turn = start.pending?.kind === "fix" ? start.pending : null;
    if (turn === null) {
      const key = repairTurnKeyOf(start);
      const sent = yield* threads.sendToThread({
        projectId: start.projectId,
        commandId: CommandId.make(key),
        threadId: start.authorThreadId,
        messageId: MessageId.make(key),
        text: repairPrompt(start, repair),
        attachments: [],
        mode: "queue",
        outputSchema: REPAIR_OUTPUT_SCHEMA,
        createdBy: "system",
        creationSource: "server",
      });
      turn = { kind: "fix", threadId: start.authorThreadId, runId: sent.run.id };
      if ((yield* updateLoop(start.id, () => ({ pending: turn }))) === undefined) return;
    }
    const run = yield* awaitTurn(start.projectId, turn);
    const how = run.output === undefined ? null : decodeRepairOutput(run.output.value);
    const head = yield* readOpenHead(start);
    if (Option.isNone(head)) return;
    const pushed = !isSameCommit(head.value, repair.headSha);
    const endedAt = yield* now;
    yield* updateLoop(start.id, (loop) => ({
      pending: null,
      ...closeRepair(loop, { endedAt, pushed, how }),
      ...(pushed
        ? { status: "reviewing", extraRounds: loop.extraRounds + 1, mergesItself: false }
        : { status: "awaiting-approval", readyReason: "passed" }),
    }));
  });

  /** New commits after the review: review them, and bring the card back after. */
  const reviewAgain = (loopId: string) =>
    updateLoop(loopId, (loop) => ({
      status: "reviewing",
      waitsForHost: false,
      readyReason: null,
      extraRounds: loop.extraRounds + 1,
      error: null,
      mergesItself: false,
    }));

  /** Gives the author what stops the merge, unless the loop moved on from `status` meanwhile. */
  const startRepair = (
    loopId: string,
    status: O8ReviewLoop["status"],
    headSha: string,
    repair: RepairNeed,
  ) =>
    Effect.flatMap(now, (startedAt) =>
      updateLoop(loopId, (current) =>
        current.status === status && current.headSha === headSha
          ? {
              status: "fixing",
              readyReason: null,
              error: null,
              repairs: [
                ...(current.repairs ?? []),
                { ...repair, headSha, startedAt, endedAt: null, pushed: null, how: null },
              ],
            }
          : {},
      ),
    );

  /** Looks at a merge its host does in its own time. True asks for another look right away. */
  const followHost = Effect.fn("O8ReviewLoop.followHost")(function* (loop: O8ReviewLoop) {
    if (Date.parse(yield* now) - Date.parse(loop.updatedAt) < HOST_SETTLES_MS) return false;
    const open = yield* readOpen(loop);
    if (Option.isNone(open) || open.value.headSha === undefined || loop.headSha === null)
      return false;
    const { autoMergeEnabled, headSha, mergeQueue, mergeQueueRemoval } = open.value;
    // The yes was for the reviewed commit, so the host must not merge a newer one on it.
    if (!isSameCommit(headSha, loop.headSha) || wasRetargeted(loop, open.value)) {
      if (autoMergeEnabled === true || mergeQueue !== undefined)
        yield* pullRequests.runAction({ ...refOf(loop), action: "disable-auto-merge" });
      yield* reviewAgain(loop.id);
      return true;
    }
    // Absent means the host does not say, not that it let go of the merge.
    if (mergeQueue !== undefined || autoMergeEnabled !== false) {
      const { mergeQueue: last } = loop;
      if (last?.state !== mergeQueue?.state || last?.position !== mergeQueue?.position)
        yield* updateLoop(loop.id, ({ updatedAt }) => ({ mergeQueue, updatedAt }));
      return false;
    }
    const reason = mergeQueueRemoval?.reason ?? null;
    yield* updateLoop(loop.id, () => ({
      status: "awaiting-approval",
      waitsForHost: false,
      mergeQueue: undefined,
      mergesItself: false,
      error: `Not merged: it left the merge queue before it went in${reason === null ? "" : ` (${reason})`}.`,
    }));
    return true;
  });

  /** The reviewed commit is in the host's queue, put there by someone outside the loop. */
  const joinQueue = Effect.fn("O8ReviewLoop.joinQueue")(function* (
    { id, headSha, baseBranch }: O8ReviewLoop,
    detail: PullRequestDetail,
  ) {
    const { mergeQueue } = detail;
    if (
      mergeQueue === undefined ||
      headSha === null ||
      detail.headSha === undefined ||
      !isSameCommit(detail.headSha, headSha) ||
      wasRetargeted({ baseBranch }, detail)
    )
      return false;
    const joined = yield* updateLoop(id, (current) =>
      current.status === "awaiting-approval" && current.headSha === headSha
        ? { status: "merging", waitsForHost: true, mergeQueue, error: null }
        : {},
    );
    return joined?.status === "merging";
  });

  const leaveQueue: ReviewLoopService["Service"]["leaveQueue"] = Effect.fn(
    "O8ReviewLoop.leaveQueue",
  )(function* ({ loopId }) {
    const loop = yield* requireLoop(loopId);
    if (loop.status !== "merging" || loop.waitsForHost !== true)
      return yield* refuse("It is not waiting to merge any more.");
    yield* pullRequests.runAction({ ...refOf(loop), action: "disable-auto-merge" }).pipe(
      Effect.mapError((cause) => refuse(describe(cause))),
      // It may have gone in just now, which the next look tells.
      Effect.tapError(() => runDriver(loopId)),
    );
    const left = yield* updateLoop(loopId, (current) =>
      current.status === "merging"
        ? {
            status: "awaiting-approval",
            waitsForHost: false,
            mergeQueue: undefined,
            mergesItself: false,
            error: null,
          }
        : {},
    );
    return left ?? loop;
  });

  /** Merges the reviewed commit, or reviews again when it is no longer the head. */
  const merge = Effect.fn("O8ReviewLoop.merge")(function* (
    input: O8ReviewLoopApproveInput,
    options: { readonly mergesItself: boolean },
  ) {
    const claimed = yield* store.modify((state) => {
      const loop = state.loops.find((candidate) => candidate.id === input.loopId);
      if (loop === undefined) return Effect.fail(refuse("That review is no longer here."));
      if (loop.status !== "awaiting-approval") {
        return Effect.fail(refuse("This pull request is not waiting for approval."));
      }
      if (loop.headSha === null || !isSameCommit(loop.headSha, input.headSha)) {
        return Effect.fail(refuse("The card is out of date. Open it again."));
      }
      const next: O8ReviewLoop = {
        ...loop,
        status: "merging",
        error: null,
        mergesItself: options.mergesItself,
        waitsForHost: false,
        mergeQueue: undefined,
      };
      return Effect.succeed([
        next,
        {
          ...state,
          loops: state.loops.map((candidate) => (candidate.id === loop.id ? next : candidate)),
        },
      ] as const);
    });
    const merged = yield* Effect.gen(function* () {
      const detail = yield* pullRequests.detail(refOf(claimed));
      if (detail.state === "merged") {
        return yield* updateLoop(claimed.id, () => ({
          status: "merged",
          mergedSha: detail.headSha ?? null,
          mergesItself: false,
        }));
      }
      if (detail.state !== "open") {
        return yield* updateLoop(claimed.id, () => ({ status: "closed" }));
      }
      if (
        detail.headSha === undefined ||
        !isSameCommit(detail.headSha, input.headSha) ||
        wasRetargeted(claimed, detail)
      ) {
        return yield* reviewAgain(claimed.id);
      }
      const { mergeQueue } = detail;
      if (mergeQueue !== undefined)
        return yield* updateLoop(claimed.id, () => ({ waitsForHost: true, mergeQueue }));
      // The host would refuse it. The owner asked, so the loop's own limit on repairs is no bar.
      if (
        detail.mergeability === "conflicting" &&
        claimed.readyReason === "passed" &&
        claimed.reviewOnly !== true &&
        (yield* isThreadOpen(claimed.authorThreadId))
      ) {
        return yield* startRepair(claimed.id, "merging", input.headSha, {
          kind: "conflict",
          checks: [],
        });
      }
      if (detail.isDraft) {
        yield* pullRequests.runAction({ ...refOf(claimed), action: "ready" });
      }
      const after = yield* pullRequests.runAction({
        ...refOf(claimed),
        action: "merge",
        expectedHeadSha: input.headSha,
        replyWithSummary: true,
      });
      return yield* updateLoop(claimed.id, () =>
        after?.state === "merged"
          ? { status: "merged", mergedSha: input.headSha }
          : { waitsForHost: true, mergeQueue: after?.mergeQueue },
      );
    }).pipe(
      // A client that drops mid-merge must not leave the card stuck in "merging".
      Effect.uninterruptible,
      Effect.catch((cause) =>
        isHeadMoved(cause)
          ? reviewAgain(claimed.id)
          : updateLoop(claimed.id, () => ({
              status: "awaiting-approval",
              error: `Not merged: ${describe(cause)}`,
              mergesItself: false,
            })),
      ),
    );
    if (merged !== undefined && (merged.status === "merged" || merged.status === "closed")) {
      yield* settleReviewer(
        merged.reviewerThreadId,
        `${REVIEWER_THREAD_PREFIX}${merged.id}:approved:${merged.status}`,
      );
    }
    return merged ?? claimed;
  });

  const handOver = (loopId: string, error: string | null) =>
    updateLoop(loopId, (current) =>
      current.status === "awaiting-approval" ? { mergesItself: false, error } : {},
    );

  /** The newest commit of the branch a pull request goes into. */
  const newestBase = Effect.fn("O8ReviewLoop.newestBase")(function* (cwd: string, branch: string) {
    const remote = `refs/remotes/origin/${branch}`;
    const run = (args: ReadonlyArray<string>) =>
      git.execute({ operation: "o8ReviewLoop.newestBase", cwd, args, timeoutMs: 60_000 });
    yield* run(["fetch", "--quiet", "--no-tags", "origin", `+refs/heads/${branch}:${remote}`]);
    return (yield* run(["rev-parse", remote])).stdout.trim();
  });

  /** Tests a passed pull request, until it ends or its answer is no longer wanted. */
  const runTest = Effect.fn("O8ReviewLoop.runTest")(function* (
    loop: O8ReviewLoop,
    pair: Pick<O8ReviewTest, "command" | "headSha" | "baseSha">,
    workspaceRoot: string,
  ) {
    const started: O8ReviewTest = {
      ...pair,
      startedAt: yield* now,
      endedAt: null,
      outcome: null,
    };
    const tried =
      projectOf(yield* store.get, loop.projectId).breaks === false ? [] : breaksOf(loop);
    // What this commit's tests noticed once they notice on a newer base too.
    const noticed =
      loop.test !== undefined && isSameCommit(loop.test.headSha, pair.headSha)
        ? (loop.test.breaks ?? []).filter((one) => one.noticed === true)
        : [];
    const breaks = tried.filter(({ what }) => !noticed.some((one) => one.what === what));
    yield* updateLoop(loop.id, () => ({ test: started }));
    const isWanted = (state: O8ReviewLoopState) => {
      const current = state.loops.find((candidate) => candidate.id === loop.id);
      const { enabled, testCommand } = projectOf(state, loop.projectId);
      return (
        current?.status === "awaiting-approval" &&
        current.headSha === loop.headSha &&
        enabled &&
        testCommand === pair.command
      );
    };
    const ended = yield* Effect.raceFirst(
      combinedTest
        .run({ projectId: loop.projectId, workspaceRoot, ...pair, breaks })
        .pipe(Effect.asSome),
      store.changes.pipe(
        Stream.filter((state) => !isWanted(state)),
        Stream.runHead,
        Effect.as(Option.none()),
      ),
    );
    const endedAt = yield* now;
    yield* updateLoop(loop.id, () => ({
      test: Option.isSome(ended)
        ? {
            ...started,
            ...ended.value,
            ...(ended.value.outcome === "passed" && tried.length > 0
              ? { breaks: [...noticed, ...(ended.value.breaks ?? [])] }
              : {}),
            endedAt,
          }
        : undefined,
    }));
  });

  /**
   * The last steps to a merge once the host's side is ready. "again" asks for another look from
   * the start, since much can change while a test runs.
   */
  const finish = Effect.fn("O8ReviewLoop.finish")(function* (
    loop: O8ReviewLoop,
    detail: PullRequestDetail,
    headSha: string,
    mergesItself: boolean,
  ) {
    const { workspaceRoot, baseBranch } = detail;
    const settings = projectOf(yield* store.get, loop.projectId);
    const command = settings.testCommand ?? null;
    if (command === null && !mergesItself) return "done";
    let runsNothing = false;
    if (
      detail.headSha === undefined ||
      !isSameCommit(detail.headSha, headSha) ||
      wasRetargeted(loop, detail)
    ) {
      if (mergesItself) yield* reviewAgain(loop.id);
      return "done";
    }
    if (mergesItself) {
      // Also for a review that passed before its code was known to be someone else's.
      if (!mayRunItsCode(detail))
        return {
          held: "Someone else opened it, so it waits for you.",
        };
      const change = yield* readChange({ git, cwd: workspaceRoot, baseBranch, headSha });
      const held =
        (yield* packagesHeld(change, runner)) ??
        (yield* areasHeld(change, {
          off: settings.areasOff ?? [],
          paths: settings.heldPaths ?? [],
        }));
      if (held !== null) {
        yield* handOver(loop.id, held);
        return "again";
      }
      runsNothing = yield* onlyDocuments(change);
    }
    if (command === null) {
      if (!runsNothing && !hasGreenTest(detail.checks)) return { held: NOTHING_TESTED };
    } else {
      if (loop.reviewOnly === true || !mayRunItsCode(detail))
        return {
          held: "Someone else opened it, so its code was not run here and it waits for you.",
        };
      const tested = { command, headSha, baseSha: loop.test?.baseSha ?? "" };
      // One that waits for the owner is tested once; one that merges, against the newest base.
      if (mergesItself || testSays(loop.test, tested) === "run")
        tested.baseSha = yield* newestBase(workspaceRoot, baseBranch);
      const says = testSays(loop.test, tested);
      if (says === "run") {
        yield* runTest(loop, tested, workspaceRoot);
        return "again";
      }
      if (says !== "passed") return says;
    }
    if (mergesItself) yield* merge({ loopId: loop.id, headSha }, { mergesItself: true });
    return "done";
  });

  /**
   * After a pass: a failed check, a failed test or a conflict goes back to the author, and in a
   * project that asks for it, what is tested merges. True asks for another look right away.
   */
  const afterPass = Effect.fn("O8ReviewLoop.afterPass")(
    function* (loop: O8ReviewLoop) {
      const { headSha, projectId } = loop;
      checksRunning.delete(loop.id);
      if (loop.status === "merging" && loop.waitsForHost === true) return yield* followHost(loop);
      if (loop.status !== "awaiting-approval" || loop.readyReason !== "passed" || headSha === null)
        return false;
      const state = yield* store.get;
      const mergesItself = loop.mergesItself === true && mergesOnItsOwn(state, projectId);
      if (loop.mergesItself === true && !mergesItself) yield* handOver(loop.id, null);
      const open = yield* readOpen(loop);
      if (Option.isNone(open) || (yield* joinQueue(loop, open.value))) return false;
      if (!mergesItself) yield* noteNewer(loop, open.value);
      const repairs = loop.reviewOnly !== true && projectOf(state, projectId).enabled;
      if (!mergesItself && !repairs) return false;
      const ready = readyToMergeItself(open.value);
      // One at a time, so no other merge comes between a test and the merge it was for.
      if (ready === "wait" || (ready === "merge" && finishing.has(projectId))) {
        checksRunning.add(loop.id);
        return false;
      }
      let next: Exclude<typeof ready, "merge"> | "done" | "again";
      if (ready === "merge") {
        finishing.add(projectId);
        next = yield* finish(loop, open.value, headSha, mergesItself).pipe(
          Effect.ensuring(Effect.sync(() => finishing.delete(projectId))),
        );
      } else next = ready;
      if (typeof next === "string") return next === "again";
      const { held, repair } = next;
      if (
        repairs &&
        repair !== undefined &&
        mayRepair(loop, repair) &&
        open.value.headSha !== undefined &&
        isSameCommit(open.value.headSha, headSha) &&
        (yield* isThreadOpen(loop.authorThreadId))
      ) {
        yield* startRepair(loop.id, "awaiting-approval", headSha, repair);
        return false;
      }
      // The host's own checks speak for themselves beside a card the owner merges.
      if (mergesItself || (ready === "merge" && loop.error === null)) {
        const tried = loop.repairs?.findLast((made) => made.headSha === headSha);
        const why = repair !== undefined && tried?.pushed === false ? tried.how : null;
        yield* handOver(loop.id, why === null ? held : `${held}\nIts author says: ${why}`);
      }
      return false;
    },
    // The host may be out of reach for a moment, or the owner got there first: look again later.
    (effect, loop) =>
      effect.pipe(
        Effect.catch((cause) =>
          Effect.logWarning("oper8 review loop could not follow up on a passed pull request yet", {
            loopId: loop.id,
            cause,
          }).pipe(Effect.as(false)),
        ),
      ),
  );

  /** Whether the owner decides about this commit next, so pictures of it would help. */
  const wantsPictures = (state: O8ReviewLoopState, loopId: string, headSha?: string) => {
    const loop = state.loops.find((candidate) => candidate.id === loopId);
    if (loop === undefined || loop.headSha === null || loop.reviewerThreadId === null) return null;
    const { enabled, pictures: on } = projectOf(state, loop.projectId);
    return enabled &&
      on !== false &&
      loop.status === "awaiting-approval" &&
      loop.readyReason === "passed" &&
      loop.reviewOnly !== true &&
      loop.mergesItself !== true &&
      (headSha === undefined || loop.headSha === headSha)
      ? { loop, headSha: loop.headSha, reviewerThreadId: loop.reviewerThreadId }
      : null;
  };

  /** Asks the reviewer for pictures; null when the change shows nothing, or nothing new. */
  const startPictures = Effect.fn("O8ReviewLoop.startPictures")(function* ({
    loop,
    headSha,
    reviewerThreadId,
  }: NonNullable<ReturnType<typeof wantsPictures>>) {
    const detail = yield* pullRequests.detail(refOf(loop));
    const { workspaceRoot, baseBranch } = detail;
    const change =
      mayRunItsCode(detail) && (yield* isThreadOpen(reviewerThreadId))
        ? yield* readChange({ git, cwd: workspaceRoot, baseBranch, headSha })
        : null;
    const status =
      change === null
        ? null
        : yield* change.read(["diff", "--name-status", "-z", "-M", change.from, headSha]);
    const files = [
      ...new Set(readNameStatus(status ?? "").flatMap(({ from, to }) => to ?? from ?? [])),
    ].filter(isOnAPage);
    if (change === null || files.length === 0) {
      nothingToSee.add(`${loop.id}@${headSha}`);
      return null;
    }
    const had = loop.pictures;
    if (had !== undefined && had.endedAt !== null) {
      /** The files on a page as this pair of commits has them, both sides. */
      const seen = (from: string, to: string) =>
        change.read(["diff", "--raw", "--no-abbrev", from, to, "--", ...files]);
      const look = yield* seen(change.from, headSha);
      if (look !== null && look === (yield* seen(had.baseSha, had.headSha))) {
        yield* updatePictures(loop.id, () => ({ ...had, headSha, baseSha: change.from }));
        return null;
      }
    }
    const started: O8ReviewPictures = {
      headSha,
      baseSha: change.from,
      startedAt: yield* now,
      endedAt: null,
      runId: null,
      pairs: [],
      note: null,
    };
    yield* updatePictures(loop.id, () => started);
    const folders = yield* pictures.open({
      loopId: loop.id,
      workspaceRoot,
      baseSha: change.from,
      headSha,
    });
    const key = picturesTurnKeyOf(loop.id, started.startedAt);
    const sent = yield* threads.sendToThread({
      projectId: loop.projectId,
      commandId: CommandId.make(key),
      threadId: reviewerThreadId,
      messageId: MessageId.make(key),
      text: picturesPrompt(loop, files, folders, workspaceRoot),
      attachments: [],
      mode: "queue",
      outputSchema: PICTURES_OUTPUT_SCHEMA,
      createdBy: "system",
      creationSource: "server",
    });
    const asked = { ...started, runId: sent.run.id };
    yield* updatePictures(loop.id, () => asked);
    return asked;
  });

  /**
   * Has the reviewer of a passed change show the owner what it looks like before and after. It
   * stops when the owner no longer decides about that commit; a shutdown leaves it to resume.
   */
  const takePictures = Effect.fn("O8ReviewLoop.takePictures")(function* (loopId: string) {
    const wanted = wantsPictures(yield* store.get, loopId);
    if (wanted === null) return;
    const { loop, headSha, reviewerThreadId } = wanted;
    const before = o8ReviewPicturesNow(loop);
    if (before !== null && before.endedAt !== null) return;
    /** Changes the pictures being taken, unless something else took their place. */
    const end = (change: (current: O8ReviewPictures) => O8ReviewPictures | undefined) =>
      updatePictures(loopId, (current) => (current?.endedAt === null ? change(current) : current));
    const endWithout = (note: string) =>
      Effect.flatMap(now, (endedAt) => end((current) => ({ ...current, endedAt, note })));

    yield* Effect.gen(function* () {
      const asked =
        before !== null && before.runId !== null ? before : yield* startPictures(wanted);
      if (asked === null || asked.runId === null) return;
      const { runId } = asked;
      const run = yield* awaitTurn(loop.projectId, {
        kind: "review",
        threadId: reviewerThreadId,
        runId,
      }).pipe(
        Effect.asSome,
        Effect.raceFirst(
          store.changes.pipe(
            Stream.filter((state) => wantsPictures(state, loopId, headSha) === null),
            Stream.runHead,
            Effect.as(Option.none()),
          ),
        ),
        Effect.timeoutOption(PICTURES_TIME_LIMIT),
      );
      const answer = Option.flatten(run);
      if (Option.isNone(answer)) {
        yield* Option.isNone(run)
          ? endWithout("Taking them took too long, so there are none.")
          : end(() => undefined);
        // Whatever the reviewer is needed for next must not wait behind this.
        yield* threads
          .interruptThread({
            projectId: loop.projectId,
            commandId: CommandId.make(`${picturesTurnKeyOf(loopId, asked.startedAt)}:stop`),
            threadId: reviewerThreadId,
            runId: runId as RunId,
            followRestart: true,
          })
          .pipe(Effect.ignore({ log: true }));
        return;
      }
      const output =
        answer.value.output === undefined ? null : decodePicturesOutput(answer.value.output.value);
      if (output === null) return yield* endWithout("The reviewer stopped before it took any.");
      const pairs = yield* pictures.keep({ loopId, headSha, pictures: output.pictures });
      const endedAt = yield* now;
      yield* end((current) => ({ ...current, endedAt, pairs, note: output.note }));
      yield* settleReviewer(reviewerThreadId, `${runId}:pictures-settle`);
    }).pipe(
      Effect.catch((cause) =>
        Effect.logWarning("oper8 review loop could not get pictures of a change", {
          loopId,
          cause,
        }).pipe(Effect.andThen(endWithout("They could not be taken here."))),
      ),
      Effect.andThen(pictures.close(loopId)),
    );
  });

  const photograph = Effect.fn("O8ReviewLoop.photograph")(function* (loopId: string) {
    const wanted = wantsPictures(yield* store.get, loopId);
    if (
      wanted === null ||
      // Its author may have to push again.
      checksRunning.has(loopId) ||
      nothingToSee.has(`${loopId}@${wanted.headSha}`) ||
      (o8ReviewPicturesNow(wanted.loop)?.endedAt ?? null) !== null
    )
      return;
    yield* FiberMap.run(cameras, loopId, { onlyIfMissing: true })(
      camera.withPermits(1)(takePictures(loopId)),
    );
  });

  /** Runs the loop until it waits for the owner or ends. A shutdown leaves it to resume. */
  const drive = Effect.fn("O8ReviewLoop.drive")(function* (loopId: string) {
    yield* Effect.gen(function* () {
      while (true) {
        const loop = yield* loopOf(loopId);
        if (loop === undefined) return;
        const repair = o8ReviewRepairNow(loop);
        if (loop.status === "reviewing") yield* reviewStep(loop);
        else if (repair !== null) yield* repairStep(loop, repair);
        else if (loop.status === "fixing") yield* fixStep(loop);
        else {
          if (yield* afterPass(loop)) continue;
          // A newer commit goes back to the reviewer, and the owner may have sent it back meanwhile.
          const after = yield* loopOf(loopId);
          if (after?.status !== "reviewing" && after?.status !== "fixing")
            return yield* photograph(loopId);
        }
      }
    }).pipe(
      Effect.catchCause((cause) =>
        Cause.hasInterruptsOnly(cause)
          ? Effect.void
          : Effect.logWarning("oper8 review loop stopped", { loopId, cause }).pipe(
              Effect.andThen(now),
              Effect.andThen((endedAt) =>
                updateLoop(loopId, (loop) => ({
                  status: "failed",
                  pending: null,
                  error: describe(Cause.squash(cause)),
                  ...closeRepair(loop, { endedAt, pushed: false, how: null }),
                })),
              ),
              Effect.ignore,
            ),
      ),
    );
  });

  const runDriver = (loopId: string) =>
    FiberMap.run(drivers, loopId, { onlyIfMissing: true })(drive(loopId)).pipe(Effect.asVoid);

  /**
   * Looks at what waits for the owner: a pull request merged or closed on its host ends, and one
   * that passed may have failed a check or met a conflict since.
   */
  const checkWaiting = Effect.fn("O8ReviewLoop.checkWaiting")(function* (number?: number) {
    const { loops } = yield* store.get;
    yield* Effect.forEach(
      loops.filter(
        (loop) =>
          (loop.status === "awaiting-approval" || loop.status === "failed") &&
          (number === undefined || loop.number === number),
      ),
      (loop) =>
        loop.status === "awaiting-approval" && loop.readyReason === "passed"
          ? runDriver(loop.id)
          : readOpen(loop).pipe(
              Effect.flatMap((open) =>
                Option.isSome(open) && loop.status === "awaiting-approval"
                  ? Effect.andThen(joinQueue(loop, open.value), noteNewer(loop, open.value))
                  : Effect.void,
              ),
              Effect.catchCause((cause) =>
                Effect.logWarning("oper8 review loop could not check a waiting pull request", {
                  loopId: loop.id,
                  cause,
                }),
              ),
            ),
      { discard: true },
    );
  });

  /** Starts a loop for each open pull request the thread links after the project's switch went on. */
  const onThread = Effect.fn("O8ReviewLoop.onThread")(function* (
    thread: Pick<OrchestrationV2AppThread, "id" | "projectId" | "pullRequests">,
  ) {
    if (thread.id.startsWith(REVIEWER_THREAD_PREFIX)) return;
    const links = visibleThreadPullRequests(thread.pullRequests ?? []);
    if (links.length === 0) return;
    const createdAt = yield* now;
    const ended: Array<{
      readonly id: string;
      readonly reviewerThreadId: ThreadId | null;
      readonly status: "merged" | "closed";
    }> = [];
    const changed: Array<number> = [];
    const started = yield* store.modify((state) => {
      const settings = projectOf(state, thread.projectId);
      const added: Array<O8ReviewLoop> = [];
      let loops = state.loops;
      for (const link of links) {
        const host = normalizeThreadPullRequestKey(link).host;
        const id = loopIdOf({ host, repository: link.repository, number: link.number });
        const existing = loops.find((loop) => loop.id === id);
        const state_ = link.snapshot?.state;
        if (existing !== undefined) {
          const at = link.snapshot?.updatedAt ?? null;
          if (existing.status === "awaiting-approval" && state_ === "open" && at !== null) {
            if (linkSeenAt.get(id) !== at) changed.push(link.number);
            linkSeenAt.set(id, at);
          }
          // Merged or closed on the host while the card, or the merge itself, waited.
          if (
            (existing.status === "awaiting-approval" ||
              existing.status === "failed" ||
              existing.waitsForHost === true) &&
            (state_ === "merged" || state_ === "closed")
          ) {
            ended.push({ id, reviewerThreadId: existing.reviewerThreadId, status: state_ });
            loops = loops.map((loop) =>
              loop.id === id
                ? {
                    ...loop,
                    status: state_,
                    waitsForHost: false,
                    mergeQueue: undefined,
                    statusSince: createdAt,
                    updatedAt: createdAt,
                  }
                : loop,
            );
          }
          continue;
        }
        if (
          !settings.enabled ||
          settings.enabledAt === null ||
          state_ !== "open" ||
          link.linkedAt < settings.enabledAt
        ) {
          continue;
        }
        const loop: O8ReviewLoop = {
          id,
          projectId: thread.projectId,
          authorThreadId: thread.id,
          reviewerThreadId: null,
          reviewerModel: null,
          host,
          repository: link.repository,
          number: link.number,
          url: link.url,
          title: link.snapshot?.title ?? `#${link.number}`,
          status: "reviewing",
          readyReason: null,
          headSha: null,
          rounds: [],
          maxRounds: settings.maxRounds,
          extraRounds: 0,
          pending: null,
          error: null,
          mergedSha: null,
          createdAt,
          updatedAt: createdAt,
        };
        added.push(loop);
        loops = [...loops, loop];
      }
      return Effect.succeed([added, { ...state, loops }] as const);
    });
    yield* Effect.forEach(
      ended,
      (loop) =>
        settleReviewer(
          loop.reviewerThreadId,
          `${REVIEWER_THREAD_PREFIX}${loop.id}:synced:${loop.status}`,
        ),
      { discard: true },
    );
    yield* Effect.forEach(started, (loop) => runDriver(loop.id), { discard: true });
    yield* Effect.forEach(changed, (number) => checkWaiting(number), { discard: true });
  });

  const setProject: ReviewLoopService["Service"]["setProject"] = Effect.fn(
    "O8ReviewLoop.setProject",
  )(function* (input) {
    const at = yield* now;
    const testCommand = input.testCommand?.trim() || null;
    return yield* store.modify((state) => {
      const current = projectOf(state, input.projectId);
      const enabled = input.enabled ?? current.enabled;
      const next: O8ReviewProjectSettings = {
        ...current,
        enabled,
        enabledAt: enabled ? (current.enabled ? current.enabledAt : at) : null,
        ...(input.reviewerModel === undefined ? {} : { reviewerModel: input.reviewerModel }),
        ...(input.maxRounds === undefined ? {} : { maxRounds: input.maxRounds }),
        ...(input.autoMerge === undefined ? {} : { autoMerge: input.autoMerge }),
        ...(input.testCommand === undefined ? {} : { testCommand }),
        ...(input.areasOff === undefined ? {} : { areasOff: input.areasOff }),
        ...(input.heldPaths === undefined ? {} : { heldPaths: input.heldPaths }),
        ...(input.pictures === undefined ? {} : { pictures: input.pictures }),
        ...(input.breaks === undefined ? {} : { breaks: input.breaks }),
        ...(input.mergeLock === undefined ? {} : { mergeLock: input.mergeLock }),
      };
      // What waited only because nothing tested it has a test now.
      const freed = (loop: O8ReviewLoop) =>
        testCommand !== null &&
        next.autoMerge === true &&
        loop.projectId === input.projectId &&
        loop.status === "awaiting-approval" &&
        loop.error === NOTHING_TESTED;
      return Effect.succeed([
        next,
        {
          ...state,
          projects: [
            ...state.projects.filter((project) => project.projectId !== input.projectId),
            next,
          ],
          loops: state.loops.map((loop) =>
            freed(loop) ? { ...loop, mergesItself: true, error: null, updatedAt: at } : loop,
          ),
        },
      ] as const);
    });
  });

  const requireLoop = (loopId: string) =>
    loopOf(loopId).pipe(
      Effect.filterOrFail(
        (loop): loop is O8ReviewLoop => loop !== undefined,
        () => refuse("That review is no longer here."),
      ),
    );

  const review: ReviewLoopService["Service"]["review"] = Effect.fn("O8ReviewLoop.review")(
    function* (input) {
      const detail = yield* pullRequests
        .detail(input)
        .pipe(Effect.mapError((cause) => refuse(describe(cause))));
      if (detail.state !== "open") {
        return yield* refuse("Only an open pull request can be reviewed.");
      }
      const { host } = normalizeThreadPullRequestKey({
        host: input.host ?? new URL(detail.url).host,
        repository: input.repository,
        number: input.number,
      });
      const id = loopIdOf({ host, repository: input.repository, number: input.number });
      const createdAt = yield* now;
      const known = yield* loopOf(id);
      const reviewerGone =
        known !== undefined &&
        known.reviewerThreadId !== null &&
        !(yield* isThreadOpen(known.reviewerThreadId).pipe(
          Effect.mapError((cause) => refuse(describe(cause))),
        ));
      yield* store.modify((state) => {
        const existing = state.loops.find((loop) => loop.id === id);
        if (existing === undefined) {
          const loop: O8ReviewLoop = {
            id,
            projectId: input.projectId,
            authorThreadId: ThreadId.make(reviewerThreadIdOf(id)),
            reviewOnly: true,
            reviewerThreadId: null,
            reviewerModel: null,
            host,
            repository: input.repository,
            number: input.number,
            url: detail.url,
            title: detail.title,
            status: "reviewing",
            readyReason: null,
            headSha: null,
            rounds: [],
            maxRounds: projectOf(state, input.projectId).maxRounds,
            extraRounds: 0,
            pending: null,
            error: null,
            mergedSha: null,
            createdAt,
            updatedAt: createdAt,
          };
          return Effect.succeed([undefined, { ...state, loops: [...state.loops, loop] }] as const);
        }
        // A review that stopped, whose pull request was opened again, or whose thread is gone
        // starts over.
        const next: O8ReviewLoop =
          existing.status === "failed" ||
          existing.status === "closed" ||
          (existing.reviewOnly === true && existing.status === "awaiting-approval" && reviewerGone)
            ? {
                ...existing,
                status: "reviewing",
                readyReason: null,
                pending: null,
                error: null,
                extraRounds: existing.extraRounds + 1,
                updatedAt: createdAt,
              }
            : existing;
        return Effect.succeed([
          undefined,
          { ...state, loops: state.loops.map((loop) => (loop.id === id ? next : loop)) },
        ] as const);
      });
      yield* runDriver(id);
      const opened = yield* store.changes.pipe(
        Stream.map((state) => state.loops.find((loop) => loop.id === id)),
        Stream.filter(
          (loop): loop is O8ReviewLoop =>
            loop !== undefined && (loop.pending !== null || loop.status !== "reviewing"),
        ),
        Stream.runHead,
        Effect.timeoutOption(REVIEWER_THREAD_WAIT),
        Effect.map(Option.flatten),
      );
      if (Option.isNone(opened)) {
        return yield* refuse("The reviewer's thread is taking a while to open. Try again soon.");
      }
      if (opened.value.reviewerThreadId === null) {
        return yield* refuse(opened.value.error ?? "The review could not start.");
      }
      return opened.value;
    },
  );

  const approve: ReviewLoopService["Service"]["approve"] = Effect.fn("O8ReviewLoop.approve")(
    function* (input) {
      const merged = yield* merge(input, { mergesItself: false });
      if (merged.status === "reviewing" || merged.status === "fixing") yield* runDriver(merged.id);
      return merged;
    },
  );

  const sendBack: ReviewLoopService["Service"]["sendBack"] = Effect.fn("O8ReviewLoop.sendBack")(
    function* (input) {
      const loop = yield* requireLoop(input.loopId);
      if (loop.status !== "awaiting-approval" && loop.status !== "failed") {
        return yield* refuse("This pull request is not waiting for you.");
      }
      const last = loop.rounds.at(-1);
      const note = input.note?.trim() ?? "";
      const status =
        input.toReviewer === true ||
        loop.reviewOnly === true ||
        last === undefined ||
        last.reviewedAt === null
          ? "reviewing"
          : "fixing";
      const next = yield* updateLoop(loop.id, (current) => ({
        status,
        readyReason: null,
        error: null,
        pending: null,
        extraRounds: current.extraRounds + 1,
        mergesItself: false,
        rounds: current.rounds.map((round) =>
          round.round === last?.round && note !== "" ? { ...round, sendBackNote: note } : round,
        ),
      }));
      yield* runDriver(loop.id);
      return next ?? loop;
    },
  );

  const putAway: ReviewLoopService["Service"]["putAway"] = Effect.fn("O8ReviewLoop.putAway")(
    function* (input) {
      const loop = yield* requireLoop(input.loopId);
      if (loop.status !== "failed") {
        return yield* refuse("Only a stopped review can be put away.");
      }
      return (
        (yield* updateLoop(loop.id, ({ updatedAt }) => ({ putAway: true, updatedAt }))) ?? loop
      );
    },
  );

  const start = Effect.gen(function* () {
    // A merge that a restart cut short is checked again when the owner approves, or by the loop.
    const resumed = yield* store.modify((state) => {
      // A test that a restart cut short has no result, so it runs again. Pictures the reviewer was
      // not asked for yet start over too.
      const loops = state.loops.map(({ test, pictures: taken, ...rest }): O8ReviewLoop => {
        const loop = {
          ...rest,
          ...(test === undefined || test.outcome === null ? {} : { test }),
          ...(taken === undefined || (taken.endedAt === null && taken.runId === null)
            ? {}
            : { pictures: taken }),
        };
        return loop.status === "merging" && loop.waitsForHost !== true
          ? {
              ...loop,
              status: "awaiting-approval" as const,
              error: loop.mergesItself === true ? null : "The merge was cut short. Approve again.",
            }
          : loop;
      });
      const ruleOffers = state.ruleOffers?.map((offer) =>
        offer.status === "adding"
          ? { ...offer, status: "failed" as const, error: "Adding it was cut short." }
          : offer,
      );
      return Effect.succeed([
        loops,
        { ...state, loops, ...(ruleOffers === undefined ? {} : { ruleOffers }) },
      ] as const);
    });
    yield* Effect.forEach(
      resumed.filter((loop) => loop.status === "reviewing" || loop.status === "fixing"),
      (loop) => runDriver(loop.id),
      { discard: true },
    );
    yield* forkParked(
      Effect.forEach(
        resumed.filter(
          (loop) =>
            loop.reviewerThreadId !== null &&
            loop.pending?.kind !== "review" &&
            loop.status !== "reviewing" &&
            loop.status !== "failed",
        ),
        (loop) =>
          settleReviewer(
            loop.reviewerThreadId,
            `${REVIEWER_THREAD_PREFIX}${loop.id}:boot-settle:${loop.rounds.length}:${loop.extraRounds}`,
            { respectActiveOverride: true },
          ),
        { discard: true },
      ),
    );
    const onReviewerRunCompleted = (threadId: ThreadId, runId: RunId) =>
      store.get.pipe(
        Effect.flatMap((state) =>
          state.loops.some(
            (loop) => loop.pending?.kind === "review" && loop.pending.threadId === threadId,
          )
            ? Effect.void
            : settleReviewer(threadId, `${threadId}:run-settled:${runId}`, {
                respectActiveOverride: true,
              }),
        ),
      );
    const logSkipped = (cause: Cause.Cause<unknown>) =>
      Effect.logWarning("oper8 review loop could not read a thread's pull requests", { cause });
    // A link's first sync carries the thread; host reads that fill in its state carry the link.
    const readThreads = (threadId?: ThreadId) =>
      projections.getThreadsWithPullRequests(threadId).pipe(
        Effect.flatMap((found) => Effect.forEach(found, onThread, { discard: true })),
        Effect.catchCause(logSkipped),
      );
    yield* forkParked(
      Stream.runForEach(engine.streamDomainEvents, (event) =>
        event.type === "thread.pull-request-synced"
          ? onThread(event.payload).pipe(Effect.catchCause(logSkipped))
          : event.type === "thread.pull-request-link-updated"
            ? readThreads(event.threadId)
            : event.type === "run.updated" &&
                event.threadId.startsWith(REVIEWER_THREAD_PREFIX) &&
                event.payload.status === "completed"
              ? onReviewerRunCompleted(event.threadId, event.payload.id)
              : Effect.void,
      ).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("oper8 review loop event stream failed", { cause }),
        ),
      ),
    );
    yield* forkParked(combinedTest.sweep);
    yield* forkParked(
      camera.withPermits(1)(Effect.flatMap(store.get, ({ loops }) => pictures.sweep(loops))),
    );
    // Pull requests linked while the server was down.
    yield* forkParked(readThreads());
    yield* forkParked(checkWaiting().pipe(Effect.repeat(Schedule.spaced(WAITING_CHECK_EVERY))));
    // An agent or another screen may have queued what waits here.
    yield* forkParked(
      pullRequests.subscribeRefreshEvents.pipe(
        Stream.mapEffect(
          ({ reason, scope }) =>
            reason === "mutation" && scope?.reference !== undefined
              ? checkWaiting(scope.reference.number).pipe(Effect.delay(QUEUE_SETTLES))
              : Effect.void,
          { concurrency: "unbounded" },
        ),
        Stream.runDrain,
      ),
    );
    const followUpPassed = store.get.pipe(
      Effect.flatMap(({ loops }) =>
        Effect.forEach(
          loops.filter(
            (loop) =>
              (loop.status === "merging" && loop.waitsForHost === true) ||
              (loop.status === "awaiting-approval" &&
                (loop.mergesItself === true || checksRunning.has(loop.id))),
          ),
          (loop) => runDriver(loop.id),
          { discard: true },
        ),
      ),
    );
    yield* forkParked(followUpPassed.pipe(Effect.repeat(Schedule.spaced(PASSED_CHECK_EVERY))));
  });

  return {
    service: ReviewLoopService.of({
      subscribe: store.changes,
      setProject,
      review,
      approve,
      sendBack,
      putAway,
      leaveQueue,
      answerRule: ruleOffers.answer,
    }),
    start,
  };
});

export const layer = Layer.effect(
  ReviewLoopService,
  make.pipe(
    Effect.tap(({ start }) => start),
    Effect.map(({ service }) => service),
  ),
).pipe(Layer.provide(ProcessRunner.layer));
