/**
 * oper8's "keep going past a question": when nobody answers and more messages wait in the line, the
 * agent is told to leave that part and the question stays open for later. The question itself
 * carries that it was set aside; this is only the switch and the sign that the owner is there.
 */
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";

import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSettingsWriteScope,
  EnvironmentAuthorizationError,
} from "./auth.ts";
import { ThreadId } from "./baseSchemas.ts";

export const O8SetAsideState = Schema.Struct({ on: Schema.Boolean });
export type O8SetAsideState = typeof O8SetAsideState.Type;

export class O8SetAsideError extends Schema.TaggedError<O8SetAsideError>()("O8SetAsideError", {
  message: Schema.String,
}) {}

export const O8_SET_ASIDE_WS_METHODS = {
  subscribe: "o8SetAside.subscribe",
  setOn: "o8SetAside.setOn",
  stillHere: "o8SetAside.stillHere",
} as const;

export const O8SetAsideStillHereInput = Schema.Struct({ threadId: ThreadId });
export type O8SetAsideStillHereInput = typeof O8SetAsideStillHereInput.Type;

const RpcError = Schema.Union([O8SetAsideError, EnvironmentAuthorizationError]);

export const O8SetAsideRpcs = [
  Rpc.make(O8_SET_ASIDE_WS_METHODS.subscribe, {
    payload: Schema.Struct({}),
    success: O8SetAsideState,
    error: RpcError,
    stream: true,
  }),
  Rpc.make(O8_SET_ASIDE_WS_METHODS.setOn, {
    payload: O8SetAsideState,
    success: O8SetAsideState,
    error: RpcError,
  }),
  /** The owner is typing an answer or using the card, on any of their devices. */
  Rpc.make(O8_SET_ASIDE_WS_METHODS.stillHere, {
    payload: O8SetAsideStillHereInput,
    success: Schema.Struct({}),
    error: RpcError,
  }),
] as const;

/** Clients check these before offering the action; the server checks every request. */
export const O8_SET_ASIDE_CLIENT_GUARDED_RPC_SCOPES = {
  [O8_SET_ASIDE_WS_METHODS.setOn]: AuthSettingsWriteScope,
  [O8_SET_ASIDE_WS_METHODS.stillHere]: AuthOrchestrationOperateScope,
} as const;

export const O8_SET_ASIDE_RPC_SCOPES = {
  ...O8_SET_ASIDE_CLIENT_GUARDED_RPC_SCOPES,
  [O8_SET_ASIDE_WS_METHODS.subscribe]: AuthOrchestrationReadScope,
} as const;
