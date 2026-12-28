/**
 * oper8's Brief: one page per chat that says what the work is for, what is true, what the person
 * ruled, what is left and what proves it. The agent keeps it, the person can strike a rule, and a
 * fresh chat carries on from it instead of from the old chat's history.
 */
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";

import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  EnvironmentAuthorizationError,
} from "./auth.ts";
import { IsoDateTime, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";

const line = (max: number) => TrimmedNonEmptyString.check(Schema.isMaxLength(max));
const lines = (max: number) => Schema.Array(line(280)).check(Schema.isMaxLength(max));

export const O8BriefStep = Schema.Struct({
  text: line(200),
  state: Schema.Literals(["done", "now", "next"]),
});
export type O8BriefStep = typeof O8BriefStep.Type;

/** What the agent writes: the whole page each time, short enough to be read in a minute. */
export const O8BriefPage = Schema.Struct({
  goal: line(200),
  now: lines(8),
  rules: lines(12),
  left: Schema.Array(O8BriefStep).check(Schema.isMaxLength(12)),
  proof: lines(8),
});
export type O8BriefPage = typeof O8BriefPage.Type;

export const O8BriefRule = Schema.Struct({
  text: TrimmedNonEmptyString,
  since: IsoDateTime,
  /** Set while the person has struck it: agents stop following it. */
  struckAt: Schema.NullOr(IsoDateTime),
});
export type O8BriefRule = typeof O8BriefRule.Type;

export const O8Brief = Schema.Struct({
  threadId: ThreadId,
  ...O8BriefPage.fields,
  rules: Schema.Array(O8BriefRule),
  /** When the agent last wrote it. */
  updatedAt: IsoDateTime,
  /** The chat this one carries on from, and the newest one that carries on from here. */
  carriedFrom: Schema.NullOr(ThreadId),
  carriedTo: Schema.NullOr(ThreadId),
});
export type O8Brief = typeof O8Brief.Type;

export class O8BriefError extends Schema.TaggedError<O8BriefError>()("O8BriefError", {
  message: Schema.String,
}) {}

export const O8_BRIEF_WS_METHODS = {
  subscribe: "o8Brief.subscribe",
  strike: "o8Brief.strike",
  request: "o8Brief.request",
  carryOn: "o8Brief.carryOn",
} as const;

export const O8BriefThreadInput = Schema.Struct({ threadId: ThreadId });
export type O8BriefThreadInput = typeof O8BriefThreadInput.Type;

export const O8BriefStrikeInput = Schema.Struct({
  threadId: ThreadId,
  rule: TrimmedNonEmptyString,
  struck: Schema.Boolean,
});
export type O8BriefStrikeInput = typeof O8BriefStrikeInput.Type;

/** One chat's brief; null until its agent has written one. */
export const O8BriefView = Schema.Struct({ brief: Schema.NullOr(O8Brief) });
export type O8BriefView = typeof O8BriefView.Type;

const RpcError = Schema.Union([O8BriefError, EnvironmentAuthorizationError]);

export const O8BriefRpcs = [
  Rpc.make(O8_BRIEF_WS_METHODS.subscribe, {
    payload: O8BriefThreadInput,
    success: O8BriefView,
    error: RpcError,
    stream: true,
  }),
  Rpc.make(O8_BRIEF_WS_METHODS.strike, {
    payload: O8BriefStrikeInput,
    success: O8BriefView,
    error: RpcError,
  }),
  /** Asks the chat's agent to write its brief, or to bring it up to date. */
  Rpc.make(O8_BRIEF_WS_METHODS.request, {
    payload: O8BriefThreadInput,
    success: Schema.Struct({}),
    error: RpcError,
  }),
  /** Starts a fresh chat in the same folder that has the brief and none of the history. */
  Rpc.make(O8_BRIEF_WS_METHODS.carryOn, {
    payload: O8BriefThreadInput,
    success: Schema.Struct({ threadId: ThreadId }),
    error: RpcError,
  }),
] as const;

/** Clients check these before offering the action; the server checks every request. */
export const O8_BRIEF_CLIENT_GUARDED_RPC_SCOPES = {
  [O8_BRIEF_WS_METHODS.strike]: AuthOrchestrationOperateScope,
  [O8_BRIEF_WS_METHODS.request]: AuthOrchestrationOperateScope,
  [O8_BRIEF_WS_METHODS.carryOn]: AuthOrchestrationOperateScope,
} as const;

export const O8_BRIEF_RPC_SCOPES = {
  ...O8_BRIEF_CLIENT_GUARDED_RPC_SCOPES,
  [O8_BRIEF_WS_METHODS.subscribe]: AuthOrchestrationReadScope,
} as const;
