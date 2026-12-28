import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import {
  AuthOrchestrationReadScope,
  AuthSettingsWriteScope,
  EnvironmentAuthorizationError,
} from "./auth.ts";
import { TrimmedNonEmptyString } from "./baseSchemas.ts";

export const O8ReplyStyleSettings = Schema.Struct({
  /** Short, action-first replies and think-ahead habits for every thread the owner reads. */
  enabled: Schema.Boolean,
});
export type O8ReplyStyleSettings = typeof O8ReplyStyleSettings.Type;

export const DEFAULT_O8_REPLY_STYLE_SETTINGS: O8ReplyStyleSettings = { enabled: true };

export class O8ReplyStyleError extends Schema.TaggedError<O8ReplyStyleError>()(
  "O8ReplyStyleError",
  { message: TrimmedNonEmptyString },
) {}

export const O8_REPLY_STYLE_WS_METHODS = {
  subscribe: "o8ReplyStyle.subscribe",
  update: "o8ReplyStyle.update",
} as const;

const ReplyStyleRpcError = Schema.Union([O8ReplyStyleError, EnvironmentAuthorizationError]);

export const O8ReplyStyleRpcs = [
  Rpc.make(O8_REPLY_STYLE_WS_METHODS.subscribe, {
    payload: Schema.Struct({}),
    success: O8ReplyStyleSettings,
    error: ReplyStyleRpcError,
    stream: true,
  }),
  Rpc.make(O8_REPLY_STYLE_WS_METHODS.update, {
    payload: O8ReplyStyleSettings,
    success: O8ReplyStyleSettings,
    error: ReplyStyleRpcError,
  }),
] as const;

export const O8_REPLY_STYLE_CLIENT_GUARDED_RPC_SCOPES = {
  [O8_REPLY_STYLE_WS_METHODS.update]: AuthSettingsWriteScope,
} as const;

export const O8_REPLY_STYLE_RPC_SCOPES = {
  ...O8_REPLY_STYLE_CLIENT_GUARDED_RPC_SCOPES,
  [O8_REPLY_STYLE_WS_METHODS.subscribe]: AuthOrchestrationReadScope,
} as const;
