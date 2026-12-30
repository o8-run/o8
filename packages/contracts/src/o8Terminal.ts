import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { AuthTerminalOperateScope, EnvironmentAuthorizationError } from "./auth.ts";
import { TerminalSessionInput } from "./terminal.ts";

export const O8TerminalLocateResult = Schema.Struct({
  /** The folder a path typed now would start from; null when the server cannot tell. */
  cwd: Schema.NullOr(Schema.String),
});
export type O8TerminalLocateResult = typeof O8TerminalLocateResult.Type;

export const O8_TERMINAL_WS_METHODS = {
  locate: "o8Terminal.locate",
} as const;

export const O8TerminalRpcs = [
  Rpc.make(O8_TERMINAL_WS_METHODS.locate, {
    payload: TerminalSessionInput,
    success: O8TerminalLocateResult,
    error: EnvironmentAuthorizationError,
  }),
] as const;

export const O8_TERMINAL_CLIENT_GUARDED_RPC_SCOPES = {
  [O8_TERMINAL_WS_METHODS.locate]: AuthTerminalOperateScope,
} as const;

export const O8_TERMINAL_RPC_SCOPES = {
  ...O8_TERMINAL_CLIENT_GUARDED_RPC_SCOPES,
} as const;
