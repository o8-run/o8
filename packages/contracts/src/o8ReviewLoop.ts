/**
 * oper8's review loop: a pull request an agent opens is reviewed by another model and fixed by its
 * author. Only the exact commit that was reviewed merges, when the owner approves it or, in a
 * project that lets the loop merge, once the review passed and something tested it.
 */
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";

import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSettingsWriteScope,
  AuthSourceControlWriteScope,
  EnvironmentAuthorizationError,
} from "./auth.ts";
import {
  IsoDateTime,
  NonNegativeInt,
  PositiveInt,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { ModelSelection } from "./modelSelection.ts";
import { ProviderInstanceId } from "./providerInstance.ts";
import { PullRequestMergeQueueEntry } from "./pullRequest.ts";

export const O8_REVIEW_LOOP_DEFAULT_MAX_ROUNDS = 3;
const O8_REVIEW_LOOP_MAX_ROUNDS_LIMIT = 10;
/** How often the author may be asked to put a stopped merge right before it is the owner's turn. */
export const O8_REVIEW_LOOP_MAX_REPAIRS = 3;

export const O8_REVIEW_LOOP_ALLOWED_DRIVERS: ReadonlySet<string> = new Set([
  "claudeAgent",
  "codex",
  "antigravity",
  "gemini",
]);

export type O8ReviewerModelFamily = "claude" | "gemini" | "codex";

const O8_REVIEWER_FAMILY_ORDER: Record<O8ReviewerModelFamily, number> = {
  claude: 0,
  gemini: 1,
  codex: 2,
};

/**
 * Classifies an eligible reviewer model into the Claude, Gemini, or Codex family.
 * Excludes non-reviewer drivers (OpenCode, Pi, Grok Build, Kiro, Muse, Ollama, etc.)
 * and non-family models exposed inside multi-family harnesses (such as `gpt-oss` in Antigravity).
 */
export function resolveO8ReviewerModelFamily(
  provider: { readonly driver: string },
  model: { readonly slug: string; readonly name: string; readonly isLegacy?: boolean | undefined },
): O8ReviewerModelFamily | null {
  if (model.isLegacy === true) return null;
  if (!O8_REVIEW_LOOP_ALLOWED_DRIVERS.has(provider.driver)) return null;
  const id = `${model.slug} ${model.name}`.toLowerCase();
  if (/\bgpt[-_\s]?oss\b/.test(id)) return null;
  if (provider.driver === "claudeAgent") return "claude";
  if (provider.driver === "codex") return "codex";
  if (model.slug === "antigravity-default") return "gemini";
  if (/\bclaude\b/.test(id)) return "claude";
  if (/\bgemini\b/.test(id)) return "gemini";
  if (/\b(codex|gpt-\d|o[134]\b)/.test(id)) return "codex";
  return null;
}

export function isO8ReviewerModelEligible(
  provider: { readonly driver: string },
  model: { readonly slug: string; readonly name: string; readonly isLegacy?: boolean | undefined },
): boolean {
  return resolveO8ReviewerModelFamily(provider, model) !== null;
}

export function compareO8ReviewerModelFamily(
  left: O8ReviewerModelFamily,
  right: O8ReviewerModelFamily,
): number {
  return O8_REVIEWER_FAMILY_ORDER[left] - O8_REVIEWER_FAMILY_ORDER[right];
}

export const O8ReviewFindingSeverity = Schema.Literals(["blocker", "major", "minor"]);
export type O8ReviewFindingSeverity = typeof O8ReviewFindingSeverity.Type;

export const O8ReviewFinding = Schema.Struct({
  id: TrimmedNonEmptyString,
  severity: O8ReviewFindingSeverity,
  title: Schema.String,
  detail: Schema.String,
  file: Schema.optional(Schema.String),
  line: Schema.optional(PositiveInt),
  /** The project's own written rule this breaks, word for word, and the file it stands in. */
  rule: Schema.optional(Schema.Struct({ quote: Schema.String, source: Schema.String })),
});
export type O8ReviewFinding = typeof O8ReviewFinding.Type;

export const O8ReviewFix = Schema.Struct({
  findingId: TrimmedNonEmptyString,
  outcome: Schema.Literals(["fixed", "declined"]),
  how: Schema.String,
});
export type O8ReviewFix = typeof O8ReviewFix.Type;

/** Whether the change does what the owner asked for in the author's chat. */
export const O8ReviewAsked = Schema.Struct({
  met: Schema.Literals(["yes", "partly", "no"]),
  /** What is missing or different, in plain words; empty when it is all there. */
  note: Schema.String,
});
export type O8ReviewAsked = typeof O8ReviewAsked.Type;

/**
 * One small mistake the reviewer would like to see the tests catch: `find` stands once in `file`,
 * and becomes `replace`. After Robert C. Martin's mutants
 * (https://x.com/unclebobmartin/status/2134736942554329455); no code was taken from him.
 */
export const O8ReviewBreak = Schema.Struct({
  /** What then goes wrong, for someone who doesn't read code. */
  what: TrimmedNonEmptyString,
  file: TrimmedNonEmptyString,
  find: Schema.String,
  replace: Schema.String,
});
export type O8ReviewBreak = typeof O8ReviewBreak.Type;

export const O8ReviewRound = Schema.Struct({
  round: PositiveInt,
  reviewedSha: TrimmedNonEmptyString,
  verdict: Schema.NullOr(Schema.Literals(["pass", "changes"])),
  summary: Schema.String,
  /** Absent when the reviewer had no request to compare with, or an older one wrote the round. */
  asked: Schema.optional(O8ReviewAsked),
  findings: Schema.Array(O8ReviewFinding),
  /** Absent when the reviewer was not asked for any. */
  breaks: Schema.optional(Schema.Array(O8ReviewBreak)),
  fixes: Schema.Array(O8ReviewFix),
  /** What the owner said when sending the pull request back after this round. */
  sendBackNote: Schema.optional(Schema.String),
  startedAt: IsoDateTime,
  reviewedAt: Schema.NullOr(IsoDateTime),
  fixedAt: Schema.NullOr(IsoDateTime),
});
export type O8ReviewRound = typeof O8ReviewRound.Type;

export const O8ReviewLoopStatus = Schema.Literals([
  "reviewing",
  "fixing",
  "awaiting-approval",
  "merging",
  "merged",
  "closed",
  "failed",
]);
export type O8ReviewLoopStatus = typeof O8ReviewLoopStatus.Type;

/** Why a loop is waiting for the owner. */
export const O8ReviewLoopReadyReason = Schema.Literals([
  "passed",
  "rounds-ran-out",
  "author-pushed-nothing",
]);
export type O8ReviewLoopReadyReason = typeof O8ReviewLoopReadyReason.Type;

/**
 * The author putting right what stopped a passed pull request from merging. The loop's status is
 * "fixing" while the last one has no `endedAt`; a pushed repair is reviewed again.
 */
export const O8ReviewRepair = Schema.Struct({
  kind: Schema.Literals(["checks", "conflict"]),
  /** The checks that did not pass; empty for a conflict. */
  checks: Schema.Array(Schema.String),
  headSha: TrimmedNonEmptyString,
  startedAt: IsoDateTime,
  endedAt: Schema.NullOr(IsoDateTime),
  /** Null until it ends. */
  pushed: Schema.NullOr(Schema.Boolean),
  /** What the author did, in their words. */
  how: Schema.NullOr(Schema.String),
});
export type O8ReviewRepair = typeof O8ReviewRepair.Type;

/**
 * The project's own test of one commit mixed with one state of the branch it goes into. It says
 * nothing about any other pair, so either side moving means testing again.
 */
export const O8ReviewTest = Schema.Struct({
  command: TrimmedNonEmptyString,
  headSha: TrimmedNonEmptyString,
  baseSha: TrimmedNonEmptyString,
  startedAt: IsoDateTime,
  endedAt: Schema.NullOr(IsoDateTime),
  /** Null while it runs. */
  outcome: Schema.NullOr(
    Schema.Literals(["passed", "failed", "conflict", "timed-out", "could-not-run"]),
  ),
  /** The end of what it printed, or why it could not run; absent when it passed. */
  output: Schema.optional(Schema.String),
  /** What the same command said once the change was broken on purpose, one break at a time. */
  breaks: Schema.optional(
    Schema.Array(
      Schema.Struct({
        what: TrimmedNonEmptyString,
        /** Null when the break could not be made or its run did not finish. */
        noticed: Schema.NullOr(Schema.Boolean),
      }),
    ),
  ),
});
export type O8ReviewTest = typeof O8ReviewTest.Type;

/** A picture on the disk of the server that keeps it. */
export const O8ReviewPicture = Schema.Struct({
  path: TrimmedNonEmptyString,
  width: PositiveInt,
  height: PositiveInt,
});
export type O8ReviewPicture = typeof O8ReviewPicture.Type;

/** One thing the change makes look different. Null is a side on which it does not exist. */
export const O8ReviewPicturePair = Schema.Struct({
  shows: Schema.String,
  before: Schema.NullOr(O8ReviewPicture),
  after: Schema.NullOr(O8ReviewPicture),
});
export type O8ReviewPicturePair = typeof O8ReviewPicturePair.Type;

/** What a passed change looks like before and after, taken by its reviewer for the owner. */
export const O8ReviewPictures = Schema.Struct({
  headSha: TrimmedNonEmptyString,
  /** The commit the before pictures are of. */
  baseSha: TrimmedNonEmptyString,
  startedAt: IsoDateTime,
  /** Null while they are being taken. */
  endedAt: Schema.NullOr(IsoDateTime),
  /** The reviewer's turn that takes them, so a restart picks the wait back up. */
  runId: Schema.NullOr(TrimmedNonEmptyString),
  pairs: Schema.Array(O8ReviewPicturePair),
  /** What the owner should know about them, or why there are none. */
  note: Schema.NullOr(Schema.String),
});
export type O8ReviewPictures = typeof O8ReviewPictures.Type;

/** The turn the loop is waiting on, so a restart picks the wait back up. */
export const O8ReviewLoopPendingTurn = Schema.Struct({
  kind: Schema.Literals(["review", "fix"]),
  threadId: ThreadId,
  runId: TrimmedNonEmptyString,
});
export type O8ReviewLoopPendingTurn = typeof O8ReviewLoopPendingTurn.Type;

export const O8ReviewLoop = Schema.Struct({
  id: TrimmedNonEmptyString,
  projectId: ProjectId,
  /** For a review-only loop this is the reviewer's own thread, so older clients still decode it. */
  authorThreadId: ThreadId,
  /** The owner asked for this review and no thread here wrote the change, so nobody fixes it. */
  reviewOnly: Schema.optional(Schema.Boolean),
  reviewerThreadId: Schema.NullOr(ThreadId),
  reviewerModel: Schema.NullOr(ModelSelection),
  /** Providers that could not finish the review, so the loop picked another one. */
  failedReviewers: Schema.optional(Schema.Array(ProviderInstanceId)),
  host: TrimmedNonEmptyString,
  repository: TrimmedNonEmptyString,
  number: PositiveInt,
  url: TrimmedNonEmptyString,
  title: Schema.String,
  /** The pull request's size at the last read. */
  changes: Schema.optional(
    Schema.Struct({
      additions: NonNegativeInt,
      deletions: NonNegativeInt,
      changedFiles: NonNegativeInt,
    }),
  ),
  /** The branch it goes into, at the last read. */
  baseBranch: Schema.optional(TrimmedNonEmptyString),
  status: O8ReviewLoopStatus,
  readyReason: Schema.NullOr(O8ReviewLoopReadyReason),
  /** The commit the card shows; Approve merges only this one. */
  headSha: Schema.NullOr(TrimmedNonEmptyString),
  /** While it waits for the owner: the newest commit, once that is not the one the card shows. */
  newerSha: Schema.optional(TrimmedNonEmptyString),
  rounds: Schema.Array(O8ReviewRound),
  repairs: Schema.optional(Schema.Array(O8ReviewRepair)),
  test: Schema.optional(O8ReviewTest),
  pictures: Schema.optional(O8ReviewPictures),
  maxRounds: PositiveInt,
  /** Rounds the owner added by sending the pull request back. */
  extraRounds: NonNegativeInt,
  pending: Schema.NullOr(O8ReviewLoopPendingTurn),
  error: Schema.NullOr(Schema.String),
  mergedSha: Schema.NullOr(TrimmedNonEmptyString),
  /** The loop merges this one without the owner, or on a merged loop, did. */
  mergesItself: Schema.optional(Schema.Boolean),
  /** While "merging": the host has the merge and does it once its queue or its checks let it. */
  waitsForHost: Schema.optional(Schema.Boolean),
  /** Its place in the host's merge queue at the last look, while it waits there. */
  mergeQueue: Schema.optional(PullRequestMergeQueueEntry),
  /** The owner put this stopped review away. Starting it again brings it back. */
  putAway: Schema.optional(Schema.Boolean),
  /** Since when it is the owner's move, or the loop's. `updatedAt` moves with every small step. */
  statusSince: Schema.optional(IsoDateTime),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type O8ReviewLoop = typeof O8ReviewLoop.Type;

/** The repair the author is working on now, if any. */
export const o8ReviewRepairNow = (
  loop: Pick<O8ReviewLoop, "status" | "repairs">,
): O8ReviewRepair | null => {
  const last = loop.repairs?.at(-1);
  return loop.status === "fixing" && last !== undefined && last.endedAt === null ? last : null;
};

/** Whether the project's own test of a passed pull request is running now. */
export const o8ReviewTestRuns = ({ status, test }: Pick<O8ReviewLoop, "status" | "test">) =>
  status === "awaiting-approval" && test?.outcome === null;

const JUST_MERGED_MS = 10 * 60_000;

/** Whether it went in so lately that the owner may still be looking for it. */
export const o8ReviewJustMerged = (
  { status, statusSince, updatedAt }: Pick<O8ReviewLoop, "status" | "statusSince" | "updatedAt">,
  nowMs: number,
) => status === "merged" && nowMs - Date.parse(statusSince ?? updatedAt) < JUST_MERGED_MS;

/** The pictures of the commit the card shows; older ones say nothing about it. */
export const o8ReviewPicturesNow = ({
  headSha,
  pictures,
}: Pick<O8ReviewLoop, "headSha" | "pictures">): O8ReviewPictures | null =>
  pictures !== undefined && pictures.headSha === headSha ? pictures : null;

/** Parts of a project whose changes wait for the owner even where the loop merges on its own. */
export const O8HeldArea = Schema.Literals(["sign-in", "payments", "database", "release", "tests"]);
export type O8HeldArea = typeof O8HeldArea.Type;

export const O8ReviewProjectSettings = Schema.Struct({
  projectId: ProjectId,
  enabled: Schema.Boolean,
  /** Pull requests linked before this are left alone, so switching on reviews nothing old. */
  enabledAt: Schema.NullOr(IsoDateTime),
  /** Null picks a ready model other than the author's. */
  reviewerModel: Schema.NullOr(ModelSelection),
  maxRounds: PositiveInt,
  /** Merge what passes without asking the owner. Off unless they turned it on. */
  autoMerge: Schema.optional(Schema.Boolean),
  /** Tests a passed pull request together with the newest base branch before it merges. */
  testCommand: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  /** The areas the owner lets merge too. Plain text, so an older client reads a newer area. */
  areasOff: Schema.optional(Schema.Array(Schema.String)),
  /** Files and folders whose changes wait for the owner as well. */
  heldPaths: Schema.optional(Schema.Array(TrimmedNonEmptyString)),
  /** Pictures of what a passed change makes look different. On unless the owner turned it off. */
  pictures: Schema.optional(Schema.Boolean),
  /** Breaking a passed change on purpose, to see its tests notice. On unless turned off. */
  breaks: Schema.optional(Schema.Boolean),
  /** Agents neither merge nor push to the main branch themselves: the loop or the owner does. */
  mergeLock: Schema.optional(Schema.Boolean),
});
export type O8ReviewProjectSettings = typeof O8ReviewProjectSettings.Type;

/** A mistake the reviewer keeps finding, offered to the owner as one line for the rule file. */
export const O8RuleOffer = Schema.Struct({
  id: TrimmedNonEmptyString,
  /** The pull request that repeated the mistake last. Its author's chat shows the offer. */
  loopId: TrimmedNonEmptyString,
  threadId: ThreadId,
  /** The line as it goes into `file`. */
  rule: TrimmedNonEmptyString,
  file: TrimmedNonEmptyString,
  /** The pull requests the mistake was found in, newest first. */
  pullRequests: Schema.Array(PositiveInt),
  /** The findings behind it, so the same mistake is not offered twice. */
  findings: Schema.Array(TrimmedNonEmptyString),
  status: Schema.Literals(["offered", "adding", "added", "failed", "declined"]),
  error: Schema.optional(Schema.String),
  updatedAt: IsoDateTime,
});
export type O8RuleOffer = typeof O8RuleOffer.Type;

export const O8ReviewLoopState = Schema.Struct({
  projects: Schema.Array(O8ReviewProjectSettings),
  loops: Schema.Array(O8ReviewLoop),
  ruleOffers: Schema.optional(Schema.Array(O8RuleOffer)),
});
export type O8ReviewLoopState = typeof O8ReviewLoopState.Type;

export class O8ReviewLoopError extends Schema.TaggedError<O8ReviewLoopError>()(
  "O8ReviewLoopError",
  { message: Schema.String },
) {}

/** Which reviews a client follows. Without either, all of them: every one that ever ended too. */
export const O8ReviewLoopFollowInput = Schema.Struct({
  /** Only those that have not merged or closed, and what merged a moment ago. */
  open: Schema.optional(Schema.Boolean),
  /** Only a chat's own: what it reviews, and what it wrote that had not ended when this began. */
  threadId: Schema.optional(ThreadId),
});
export type O8ReviewLoopFollowInput = typeof O8ReviewLoopFollowInput.Type;

export const O8ReviewLoopSetProjectInput = Schema.Struct({
  projectId: ProjectId,
  enabled: Schema.optional(Schema.Boolean),
  reviewerModel: Schema.optional(Schema.NullOr(ModelSelection)),
  maxRounds: Schema.optional(
    PositiveInt.check(Schema.isLessThanOrEqualTo(O8_REVIEW_LOOP_MAX_ROUNDS_LIMIT)),
  ),
  autoMerge: Schema.optional(Schema.Boolean),
  /** Null, or nothing but spaces, tests nothing. */
  testCommand: Schema.optional(Schema.NullOr(Schema.String.check(Schema.isMaxLength(4_000)))),
  areasOff: Schema.optional(Schema.Array(O8HeldArea)),
  heldPaths: Schema.optional(
    Schema.Array(TrimmedNonEmptyString.check(Schema.isMaxLength(500))).check(
      Schema.isMaxLength(100),
    ),
  ),
  pictures: Schema.optional(Schema.Boolean),
  breaks: Schema.optional(Schema.Boolean),
  mergeLock: Schema.optional(Schema.Boolean),
});
export type O8ReviewLoopSetProjectInput = typeof O8ReviewLoopSetProjectInput.Type;

export const O8ReviewLoopReviewInput = Schema.Struct({
  projectId: ProjectId,
  host: Schema.optional(TrimmedNonEmptyString),
  repository: TrimmedNonEmptyString,
  number: PositiveInt,
});
export type O8ReviewLoopReviewInput = typeof O8ReviewLoopReviewInput.Type;

export const O8ReviewLoopApproveInput = Schema.Struct({
  loopId: TrimmedNonEmptyString,
  /** The commit the card showed. A different head is never merged. */
  headSha: TrimmedNonEmptyString,
});
export type O8ReviewLoopApproveInput = typeof O8ReviewLoopApproveInput.Type;

export const O8ReviewLoopSendBackInput = Schema.Struct({
  loopId: TrimmedNonEmptyString,
  note: Schema.optional(Schema.String.check(Schema.isMaxLength(8_000))),
  /** Has the reviewer read the newer commits, and asks its author for nothing. */
  toReviewer: Schema.optional(Schema.Boolean),
});
export type O8ReviewLoopSendBackInput = typeof O8ReviewLoopSendBackInput.Type;

export const O8ReviewLoopPutAwayInput = Schema.Struct({ loopId: TrimmedNonEmptyString });
export type O8ReviewLoopPutAwayInput = typeof O8ReviewLoopPutAwayInput.Type;

export const O8ReviewLoopLeaveQueueInput = Schema.Struct({ loopId: TrimmedNonEmptyString });
export type O8ReviewLoopLeaveQueueInput = typeof O8ReviewLoopLeaveQueueInput.Type;

export const O8ReviewLoopAnswerRuleInput = Schema.Struct({
  offerId: TrimmedNonEmptyString,
  /** True opens a pull request with the line; false keeps the offer away for a month. */
  accept: Schema.Boolean,
});
export type O8ReviewLoopAnswerRuleInput = typeof O8ReviewLoopAnswerRuleInput.Type;

export const O8_REVIEW_LOOP_WS_METHODS = {
  subscribe: "o8ReviewLoop.subscribe",
  setProject: "o8ReviewLoop.setProject",
  review: "o8ReviewLoop.review",
  approve: "o8ReviewLoop.approve",
  sendBack: "o8ReviewLoop.sendBack",
  putAway: "o8ReviewLoop.putAway",
  leaveQueue: "o8ReviewLoop.leaveQueue",
  answerRule: "o8ReviewLoop.answerRule",
} as const;

const RpcError = Schema.Union([O8ReviewLoopError, EnvironmentAuthorizationError]);

export const O8ReviewLoopRpcs = [
  Rpc.make(O8_REVIEW_LOOP_WS_METHODS.subscribe, {
    payload: O8ReviewLoopFollowInput,
    success: O8ReviewLoopState,
    error: RpcError,
    stream: true,
  }),
  Rpc.make(O8_REVIEW_LOOP_WS_METHODS.setProject, {
    payload: O8ReviewLoopSetProjectInput,
    success: O8ReviewProjectSettings,
    error: RpcError,
  }),
  Rpc.make(O8_REVIEW_LOOP_WS_METHODS.review, {
    payload: O8ReviewLoopReviewInput,
    success: O8ReviewLoop,
    error: RpcError,
  }),
  Rpc.make(O8_REVIEW_LOOP_WS_METHODS.approve, {
    payload: O8ReviewLoopApproveInput,
    success: O8ReviewLoop,
    error: RpcError,
  }),
  Rpc.make(O8_REVIEW_LOOP_WS_METHODS.sendBack, {
    payload: O8ReviewLoopSendBackInput,
    success: O8ReviewLoop,
    error: RpcError,
  }),
  Rpc.make(O8_REVIEW_LOOP_WS_METHODS.putAway, {
    payload: O8ReviewLoopPutAwayInput,
    success: O8ReviewLoop,
    error: RpcError,
  }),
  Rpc.make(O8_REVIEW_LOOP_WS_METHODS.leaveQueue, {
    payload: O8ReviewLoopLeaveQueueInput,
    success: O8ReviewLoop,
    error: RpcError,
  }),
  /** Starts the answer and returns; the offer's status says how it went. */
  Rpc.make(O8_REVIEW_LOOP_WS_METHODS.answerRule, {
    payload: O8ReviewLoopAnswerRuleInput,
    error: RpcError,
  }),
] as const;

/** Clients check these before offering the action; the server checks every request. */
export const O8_REVIEW_LOOP_CLIENT_GUARDED_RPC_SCOPES = {
  [O8_REVIEW_LOOP_WS_METHODS.setProject]: AuthSettingsWriteScope,
  [O8_REVIEW_LOOP_WS_METHODS.review]: AuthOrchestrationOperateScope,
  // Approving merges the pull request.
  [O8_REVIEW_LOOP_WS_METHODS.approve]: AuthSourceControlWriteScope,
  [O8_REVIEW_LOOP_WS_METHODS.sendBack]: AuthOrchestrationOperateScope,
  [O8_REVIEW_LOOP_WS_METHODS.putAway]: AuthOrchestrationOperateScope,
  [O8_REVIEW_LOOP_WS_METHODS.leaveQueue]: AuthSourceControlWriteScope,
  // A yes pushes a branch and opens a pull request.
  [O8_REVIEW_LOOP_WS_METHODS.answerRule]: AuthSourceControlWriteScope,
} as const;

export const O8_REVIEW_LOOP_RPC_SCOPES = {
  ...O8_REVIEW_LOOP_CLIENT_GUARDED_RPC_SCOPES,
  [O8_REVIEW_LOOP_WS_METHODS.subscribe]: AuthOrchestrationReadScope,
} as const;
