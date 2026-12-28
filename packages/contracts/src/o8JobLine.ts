/**
 * oper8's line of jobs: a project's ordered list of work. Each job runs in a chat and checkout of
 * its own, and starts by itself once the one before it has merged. The idea comes from Cline's
 * kanban (https://github.com/cline/kanban, Apache-2.0).
 */
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";

import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  EnvironmentAuthorizationError,
} from "./auth.ts";
import {
  GitRefName,
  IsoDateTime,
  NonNegativeInt,
  PositiveInt,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { ModelSelection } from "./modelSelection.ts";
import { RuntimeMode } from "./providerPolicy.ts";
import { PullRequestState } from "./pullRequest.ts";
import { ThreadPullRequestKey } from "./threadPullRequest.ts";

/** What a job asks of its agent. */
export const O8JobTask = TrimmedNonEmptyString.check(Schema.isMaxLength(20_000));

export const O8JobStatus = Schema.Literals([
  "waiting",
  "starting",
  "running",
  "stopped",
  "merged",
  "skipped",
]);
export type O8JobStatus = typeof O8JobStatus.Type;

/** What a running job is at. `asking` and `unreadable` may need the owner. */
export const O8JobDoing = Schema.Literals([
  "working",
  "asking",
  "usage-limit",
  "pull-request-open",
  "unreadable",
]);
export type O8JobDoing = typeof O8JobDoing.Type;

export const O8JobStopReason = Schema.Literals([
  "closed",
  "no-pull-request",
  "agent-failed",
  "agent-stopped",
  "chat-gone",
  "could-not-start",
]);
export type O8JobStopReason = typeof O8JobStopReason.Type;

export const O8JobPullRequest = Schema.Struct({
  ...ThreadPullRequestKey.fields,
  url: TrimmedNonEmptyString,
  title: Schema.String,
  state: PullRequestState,
});
export type O8JobPullRequest = typeof O8JobPullRequest.Type;

export const O8Job = Schema.Struct({
  id: TrimmedNonEmptyString,
  /** For existing work, the title of its chat or pull request. */
  task: TrimmedNonEmptyString,
  /** A chat or pull request that was already open. The line waits for it and never starts it. */
  existing: Schema.Boolean,
  /** Null uses the project's usual model. */
  model: Schema.NullOr(ModelSelection),
  addedBy: Schema.Literals(["user", "agent"]),
  /** The most an agent's job may do: no more than that agent could. Null uses the project's mode. */
  runtimeMode: Schema.NullOr(RuntimeMode),
  status: O8JobStatus,
  doing: Schema.NullOr(O8JobDoing),
  stopped: Schema.NullOr(
    Schema.Struct({
      reason: O8JobStopReason,
      /** What Git, the host or the provider said, when it said something. */
      detail: Schema.NullOr(Schema.String),
    }),
  ),
  /** Goes up when the owner has it done again, so the new try gets a chat of its own. */
  attempt: PositiveInt,
  /** Failed starts in this attempt. */
  tries: NonNegativeInt,
  threadId: Schema.NullOr(ThreadId),
  pullRequest: Schema.NullOr(O8JobPullRequest),
  startedAt: Schema.NullOr(IsoDateTime),
  endedAt: Schema.NullOr(IsoDateTime),
});
export type O8Job = typeof O8Job.Type;

export const O8JobLine = Schema.Struct({
  projectId: ProjectId,
  /** Nothing new starts. What runs goes on. */
  paused: Schema.Boolean,
  /** The branch jobs start from and merge into. Null until the first start looks it up. */
  base: Schema.NullOr(GitRefName),
  /** The last merge, which the next job's checkout has to contain. */
  mergedSha: Schema.NullOr(TrimmedNonEmptyString),
  jobs: Schema.Array(O8Job),
});
export type O8JobLine = typeof O8JobLine.Type;

export const O8JobLineState = Schema.Struct({ lines: Schema.Array(O8JobLine) });
export type O8JobLineState = typeof O8JobLineState.Type;

const ENDED: ReadonlySet<O8JobStatus> = new Set(["merged", "skipped"]);

export const isO8JobEnded = (job: Pick<O8Job, "status">): boolean => ENDED.has(job.status);

/** The one job the line is at; every later one waits for it. */
export const currentO8Job = (line: Pick<O8JobLine, "jobs">): O8Job | undefined =>
  line.jobs.find((job) => !isO8JobEnded(job));

export class O8JobLineError extends Schema.TaggedError<O8JobLineError>()("O8JobLineError", {
  message: Schema.String,
}) {}

/** Work that is already open, for the line to wait for. */
export const O8JobLineAfter = Schema.Union([
  Schema.Struct({ threadId: ThreadId }),
  Schema.Struct({ pullRequest: ThreadPullRequestKey }),
]);
export type O8JobLineAfter = typeof O8JobLineAfter.Type;

export const O8JobLineAddInput = Schema.Struct({
  projectId: ProjectId,
  jobs: Schema.Array(
    Schema.Struct({ task: O8JobTask, model: Schema.optionalKey(Schema.NullOr(ModelSelection)) }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(50)),
  after: Schema.optionalKey(O8JobLineAfter),
  /** The branch to start from, when it is not the repository's default one. */
  base: Schema.optionalKey(GitRefName),
});
export type O8JobLineAddInput = typeof O8JobLineAddInput.Type;

export const O8JobLineChangeInput = Schema.Struct({
  projectId: ProjectId,
  jobId: TrimmedNonEmptyString,
  task: Schema.optionalKey(O8JobTask),
  model: Schema.optionalKey(Schema.NullOr(ModelSelection)),
  /** Moves the job in front of this waiting one; null moves it to the end. */
  before: Schema.optionalKey(Schema.NullOr(TrimmedNonEmptyString)),
});
export type O8JobLineChangeInput = typeof O8JobLineChangeInput.Type;

export const O8JobLineRemoveInput = Schema.Struct({
  projectId: ProjectId,
  jobId: TrimmedNonEmptyString,
});
export type O8JobLineRemoveInput = typeof O8JobLineRemoveInput.Type;

/** The owner's moves. `retry` and `skip` name the job they saw, so a late click does nothing. */
export const O8JobLineSteerInput = Schema.Struct({
  projectId: ProjectId,
  move: Schema.Union([
    Schema.Struct({ type: Schema.Literals(["pause", "resume", "clear"]) }),
    Schema.Struct({ type: Schema.Literals(["retry", "skip"]), jobId: TrimmedNonEmptyString }),
  ]),
});
export type O8JobLineSteerInput = typeof O8JobLineSteerInput.Type;

export const O8_JOB_LINE_WS_METHODS = {
  subscribe: "o8JobLine.subscribe",
  add: "o8JobLine.add",
  change: "o8JobLine.change",
  remove: "o8JobLine.remove",
  steer: "o8JobLine.steer",
} as const;

const RpcError = Schema.Union([O8JobLineError, EnvironmentAuthorizationError]);

export const O8JobLineRpcs = [
  Rpc.make(O8_JOB_LINE_WS_METHODS.subscribe, {
    payload: Schema.Struct({}),
    success: O8JobLineState,
    error: RpcError,
    stream: true,
  }),
  Rpc.make(O8_JOB_LINE_WS_METHODS.add, {
    payload: O8JobLineAddInput,
    success: O8JobLine,
    error: RpcError,
  }),
  Rpc.make(O8_JOB_LINE_WS_METHODS.change, {
    payload: O8JobLineChangeInput,
    success: O8JobLine,
    error: RpcError,
  }),
  Rpc.make(O8_JOB_LINE_WS_METHODS.remove, {
    payload: O8JobLineRemoveInput,
    success: O8JobLine,
    error: RpcError,
  }),
  Rpc.make(O8_JOB_LINE_WS_METHODS.steer, {
    payload: O8JobLineSteerInput,
    success: O8JobLine,
    error: RpcError,
  }),
] as const;

/** Clients check these before offering the action; the server checks every request. */
export const O8_JOB_LINE_CLIENT_GUARDED_RPC_SCOPES = {
  [O8_JOB_LINE_WS_METHODS.add]: AuthOrchestrationOperateScope,
  [O8_JOB_LINE_WS_METHODS.change]: AuthOrchestrationOperateScope,
  [O8_JOB_LINE_WS_METHODS.remove]: AuthOrchestrationOperateScope,
  [O8_JOB_LINE_WS_METHODS.steer]: AuthOrchestrationOperateScope,
} as const;

export const O8_JOB_LINE_RPC_SCOPES = {
  ...O8_JOB_LINE_CLIENT_GUARDED_RPC_SCOPES,
  [O8_JOB_LINE_WS_METHODS.subscribe]: AuthOrchestrationReadScope,
} as const;
