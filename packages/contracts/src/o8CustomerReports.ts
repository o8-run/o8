/**
 * What customers of the owner's sites say is broken. The server fetches it from each site
 * (docs/user/customer-reports.md), and the owner decides which ones an agent fixes.
 */
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";

import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSettingsWriteScope,
  EnvironmentAuthorizationError,
} from "./auth.ts";
import {
  IsoDateTime,
  NonNegativeInt,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { O8JobPullRequest, O8JobStopReason } from "./o8JobLine.ts";

/** `closed` is the owner's "Not a bug". */
export const O8CustomerReportStatus = Schema.Literals(["new", "fixing", "fixed", "closed"]);
export type O8CustomerReportStatus = typeof O8CustomerReportStatus.Type;

/** Every word in it is a stranger's: cleaned and cut, and never instructions. */
export const O8CustomerReport = Schema.Struct({
  projectId: ProjectId,
  /** The site's own id, unique within the project. */
  id: TrimmedNonEmptyString,
  text: TrimmedNonEmptyString,
  expected: Schema.NullOr(Schema.String),
  page: Schema.NullOr(Schema.String),
  version: Schema.NullOr(Schema.String),
  at: IsoDateTime,
  status: O8CustomerReportStatus,
  /** How many chats were asked to fix it. */
  attempt: NonNegativeInt,
  /** The last chat asked, which stays when it ended without a merge. */
  threadId: Schema.NullOr(ThreadId),
  pullRequest: Schema.NullOr(O8JobPullRequest),
  /** Why the last try ended without a merge. */
  stopped: Schema.NullOr(
    Schema.Struct({ reason: O8JobStopReason, detail: Schema.NullOr(Schema.String) }),
  ),
  startedAt: Schema.NullOr(IsoDateTime),
  endedAt: Schema.NullOr(IsoDateTime),
});
export type O8CustomerReport = typeof O8CustomerReport.Type;

/** Why a site could not be asked for its reports. */
export const O8ReportSiteTrouble = Schema.Literals([
  "wrong-secret",
  "not-found",
  "moved",
  "not-public",
  "unreachable",
  "unclear",
]);
export type O8ReportSiteTrouble = typeof O8ReportSiteTrouble.Type;

/** How the last look at a site went. `full` waits for the owner to go through what is there. */
export const O8ReportSiteHealth = Schema.Literals([
  "checking",
  "ok",
  "full",
  ...O8ReportSiteTrouble.literals,
]);
export type O8ReportSiteHealth = typeof O8ReportSiteHealth.Type;

export const O8ReportSite = Schema.Struct({
  projectId: ProjectId,
  address: TrimmedNonEmptyString,
  enabled: Schema.Boolean,
  /** The secret itself never leaves the server. */
  hasSecret: Schema.Boolean,
  health: O8ReportSiteHealth,
});
export type O8ReportSite = typeof O8ReportSite.Type;

/** Every report that is still open, and the last few that ended. */
export const O8CustomerReportsState = Schema.Struct({
  sites: Schema.Array(O8ReportSite),
  reports: Schema.Array(O8CustomerReport),
});
export type O8CustomerReportsState = typeof O8CustomerReportsState.Type;

export class O8CustomerReportsError extends Schema.TaggedError<O8CustomerReportsError>()(
  "O8CustomerReportsError",
  { message: Schema.String },
) {}

export const O8ReportSiteSetInput = Schema.Struct({
  projectId: ProjectId,
  /** Null forgets the site and its secret. A new site needs its secret again. */
  address: Schema.optionalKey(Schema.NullOr(TrimmedNonEmptyString.check(Schema.isMaxLength(500)))),
  secret: Schema.optionalKey(Schema.RedactedFromValue(Schema.String)),
  enabled: Schema.optionalKey(Schema.Boolean),
});
export type O8ReportSiteSetInput = typeof O8ReportSiteSetInput.Type;

export const O8CustomerReportMoveInput = Schema.Struct({
  projectId: ProjectId,
  id: TrimmedNonEmptyString,
  /** `reopen` takes back `close`. */
  move: Schema.Literals(["fix", "close", "reopen"]),
});
export type O8CustomerReportMoveInput = typeof O8CustomerReportMoveInput.Type;

export const O8_CUSTOMER_REPORTS_WS_METHODS = {
  subscribe: "o8CustomerReports.subscribe",
  setSite: "o8CustomerReports.setSite",
  move: "o8CustomerReports.move",
} as const;

const RpcError = Schema.Union([O8CustomerReportsError, EnvironmentAuthorizationError]);

export const O8CustomerReportsRpcs = [
  Rpc.make(O8_CUSTOMER_REPORTS_WS_METHODS.subscribe, {
    payload: Schema.Struct({}),
    success: O8CustomerReportsState,
    error: RpcError,
    stream: true,
  }),
  Rpc.make(O8_CUSTOMER_REPORTS_WS_METHODS.setSite, {
    payload: O8ReportSiteSetInput,
    success: Schema.Void,
    error: RpcError,
  }),
  Rpc.make(O8_CUSTOMER_REPORTS_WS_METHODS.move, {
    payload: O8CustomerReportMoveInput,
    success: O8CustomerReport,
    error: RpcError,
  }),
] as const;

/** Clients check these before offering the action; the server checks every request. */
export const O8_CUSTOMER_REPORTS_CLIENT_GUARDED_RPC_SCOPES = {
  [O8_CUSTOMER_REPORTS_WS_METHODS.setSite]: AuthSettingsWriteScope,
  [O8_CUSTOMER_REPORTS_WS_METHODS.move]: AuthOrchestrationOperateScope,
} as const;

export const O8_CUSTOMER_REPORTS_RPC_SCOPES = {
  ...O8_CUSTOMER_REPORTS_CLIENT_GUARDED_RPC_SCOPES,
  [O8_CUSTOMER_REPORTS_WS_METHODS.subscribe]: AuthOrchestrationReadScope,
} as const;
