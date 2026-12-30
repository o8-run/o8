/**
 * What agents know about the plan's usage limits, and how much of the week each job used.
 */
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";

import {
  AuthOrchestrationReadScope,
  AuthSettingsWriteScope,
  EnvironmentAuthorizationError,
} from "./auth.ts";
import { NonNegativeInt, RunId, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";

export const O8LimitsSettings = Schema.Struct({
  /** Agents hear what is left of the plan before each turn, and hold heavy work when it is low. */
  enabled: Schema.Boolean,
});
export type O8LimitsSettings = typeof O8LimitsSettings.Type;

export const DEFAULT_O8_LIMITS_SETTINGS: O8LimitsSettings = { enabled: true };

export class O8LimitsError extends Schema.TaggedError<O8LimitsError>()("O8LimitsError", {
  message: TrimmedNonEmptyString,
}) {}

/** One turn and the agents it started. */
export const O8JobCost = Schema.Struct({
  runId: RunId,
  /** Its part of a week's limit, in percent of that limit. */
  weekPercent: Schema.Finite,
  /** What the tokens cost at list price, which a subscription does not charge. */
  usd: Schema.Finite,
  /** Some of its turns reported no usage or have no price, so it used at least this. */
  atLeast: Schema.Boolean,
  helpers: NonNegativeInt,
});
export type O8JobCost = typeof O8JobCost.Type;

export const O8JobCostsInput = Schema.Struct({ threadId: ThreadId });
export type O8JobCostsInput = typeof O8JobCostsInput.Type;

export const O8JobCosts = Schema.Struct({ jobs: Schema.Array(O8JobCost) });
export type O8JobCosts = typeof O8JobCosts.Type;

/** What each chat used of the week that is running now. Chats that used nothing are left out. */
export const O8WeekShares = Schema.Struct({
  threads: Schema.Array(Schema.Struct({ threadId: ThreadId, weekPercent: Schema.Finite })),
});
export type O8WeekShares = typeof O8WeekShares.Type;

export const O8_LIMITS_WS_METHODS = {
  subscribe: "o8Limits.subscribe",
  update: "o8Limits.update",
  jobCosts: "o8Limits.jobCosts",
  weekShares: "o8Limits.weekShares",
} as const;

const RpcError = Schema.Union([O8LimitsError, EnvironmentAuthorizationError]);

export const O8LimitsRpcs = [
  Rpc.make(O8_LIMITS_WS_METHODS.subscribe, {
    payload: Schema.Struct({}),
    success: O8LimitsSettings,
    error: RpcError,
    stream: true,
  }),
  Rpc.make(O8_LIMITS_WS_METHODS.update, {
    payload: O8LimitsSettings,
    success: O8LimitsSettings,
    error: RpcError,
  }),
  Rpc.make(O8_LIMITS_WS_METHODS.jobCosts, {
    payload: O8JobCostsInput,
    success: O8JobCosts,
    error: RpcError,
    stream: true,
  }),
  Rpc.make(O8_LIMITS_WS_METHODS.weekShares, {
    payload: Schema.Struct({}),
    success: O8WeekShares,
    error: RpcError,
  }),
] as const;

export const O8_LIMITS_CLIENT_GUARDED_RPC_SCOPES = {
  [O8_LIMITS_WS_METHODS.update]: AuthSettingsWriteScope,
} as const;

export const O8_LIMITS_RPC_SCOPES = {
  ...O8_LIMITS_CLIENT_GUARDED_RPC_SCOPES,
  [O8_LIMITS_WS_METHODS.subscribe]: AuthOrchestrationReadScope,
  [O8_LIMITS_WS_METHODS.jobCosts]: AuthOrchestrationReadScope,
  [O8_LIMITS_WS_METHODS.weekShares]: AuthOrchestrationReadScope,
} as const;
