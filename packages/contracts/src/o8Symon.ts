import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSettingsWriteScope,
  EnvironmentAuthorizationError,
} from "./auth.ts";
import { EnvironmentSymonErrand } from "./speech.ts";

/** Who speaks for Symon on a call: OpenAI's realtime voice, or Kokoro on the owner's computer. */
export const O8SymonVoice = Schema.Literals(["live", "kokoro"]);
export type O8SymonVoice = typeof O8SymonVoice.Type;

/** Work Symon sent to a chat that has not come back yet. */
export const O8SymonErrandOut = Schema.Struct({
  ...EnvironmentSymonErrand.fields,
  /** When he sent it. */
  at: Schema.String,
});
export type O8SymonErrandOut = typeof O8SymonErrandOut.Type;

/** Where Symon stands in this app, pushed as it changes so no screen has to keep asking. */
export const O8SymonState = Schema.Struct({
  /** His messages the person has not opened, on any device. */
  unread: Schema.Number,
  /** The newest unread one, for a banner; `text` is cut short. */
  newest: Schema.NullOr(
    Schema.Struct({
      seq: Schema.Number,
      kind: Schema.String,
      text: Schema.String,
      /** The chat it came back from. */
      errand: Schema.optionalKey(EnvironmentSymonErrand),
    }),
  ),
  /** The start of the last thing he wrote, read or not; an older computer does not send it. */
  said: Schema.optionalKey(Schema.String),
  latestSeq: Schema.Number,
  readSeq: Schema.Number,
  /** Requests he has not answered yet. */
  waiting: Schema.Number,
  /** The chats working for him now, oldest first; an older computer does not send it. */
  out: Schema.optionalKey(Schema.Array(O8SymonErrandOut)),
  /** False when his brain did not answer the last read. */
  reachable: Schema.Boolean,
  voice: O8SymonVoice,
  /** When the ChatGPT sign-in that "live" calls use runs out; null when there is none. */
  liveSignInExpiresAt: Schema.NullOr(Schema.String),
});
export type O8SymonState = typeof O8SymonState.Type;

export const O8_SYMON_WS_METHODS = {
  subscribe: "o8Symon.subscribe",
  markRead: "o8Symon.markRead",
  setVoice: "o8Symon.setVoice",
} as const;

export const O8SymonRpcs = [
  Rpc.make(O8_SYMON_WS_METHODS.subscribe, {
    payload: Schema.Struct({}),
    success: O8SymonState,
    error: EnvironmentAuthorizationError,
    stream: true,
  }),
  Rpc.make(O8_SYMON_WS_METHODS.markRead, {
    payload: Schema.Struct({ seq: Schema.Number }),
    success: Schema.Void,
    error: EnvironmentAuthorizationError,
  }),
  Rpc.make(O8_SYMON_WS_METHODS.setVoice, {
    payload: Schema.Struct({ voice: O8SymonVoice }),
    success: Schema.Void,
    error: EnvironmentAuthorizationError,
  }),
] as const;

export const O8_SYMON_CLIENT_GUARDED_RPC_SCOPES = {
  [O8_SYMON_WS_METHODS.markRead]: AuthOrchestrationOperateScope,
  [O8_SYMON_WS_METHODS.setVoice]: AuthSettingsWriteScope,
} as const;

export const O8_SYMON_RPC_SCOPES = {
  ...O8_SYMON_CLIENT_GUARDED_RPC_SCOPES,
  [O8_SYMON_WS_METHODS.subscribe]: AuthOrchestrationReadScope,
} as const;
