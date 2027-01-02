import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import {
  AuthOrchestrationReadScope,
  AuthTerminalOperateScope,
  EnvironmentAuthorizationError,
} from "./auth.ts";
import { TrimmedNonEmptyString } from "./baseSchemas.ts";

export const O8ComputerUseSettings = Schema.Struct({
  enabled: Schema.Boolean,
  /** Coordinate clicks stay disabled unless explicitly enabled; element indexes are preferred. */
  allowCoordinateFallback: Schema.Boolean,
  /** Custom path to an `open-computer-use` compatible MCP sidecar binary, or null for auto-detect. */
  binaryPath: Schema.NullOr(Schema.String),
  /** Optional managed Chrome/Edge profile for agents needing a full external Chromium window. */
  chromeEnabled: Schema.Boolean,
  chromeExecutablePath: Schema.NullOr(Schema.String),
});
export type O8ComputerUseSettings = typeof O8ComputerUseSettings.Type;

export const DEFAULT_O8_COMPUTER_USE_SETTINGS: O8ComputerUseSettings = {
  enabled: false,
  allowCoordinateFallback: false,
  binaryPath: null,
  chromeEnabled: false,
  chromeExecutablePath: null,
};

export const O8ComputerUseSnapshot = Schema.Struct({
  settings: O8ComputerUseSettings,
  resolvedBinaryPath: Schema.NullOr(Schema.String),
  resolvedChromePath: Schema.NullOr(Schema.String),
  chromeRunning: Schema.Boolean,
  chromeDebuggingPort: Schema.NullOr(Schema.Number),
  blockedSensitiveAppRules: Schema.Number,
});
export type O8ComputerUseSnapshot = typeof O8ComputerUseSnapshot.Type;

export const O8ComputerUseUpdateInput = Schema.Struct({
  enabled: Schema.optional(Schema.Boolean),
  allowCoordinateFallback: Schema.optional(Schema.Boolean),
  binaryPath: Schema.optional(Schema.NullOr(Schema.String)),
  chromeEnabled: Schema.optional(Schema.Boolean),
  chromeExecutablePath: Schema.optional(Schema.NullOr(Schema.String)),
});
export type O8ComputerUseUpdateInput = typeof O8ComputerUseUpdateInput.Type;

export class O8ComputerUseError extends Schema.TaggedError<O8ComputerUseError>()(
  "O8ComputerUseError",
  { message: TrimmedNonEmptyString },
) {}

export const O8_COMPUTER_USE_WS_METHODS = {
  subscribe: "o8ComputerUse.subscribe",
  updateSettings: "o8ComputerUse.updateSettings",
  launchChrome: "o8ComputerUse.launchChrome",
  stopChrome: "o8ComputerUse.stopChrome",
} as const;

const ComputerUseRpcError = Schema.Union([O8ComputerUseError, EnvironmentAuthorizationError]);

export const O8ComputerUseRpcs = [
  Rpc.make(O8_COMPUTER_USE_WS_METHODS.subscribe, {
    payload: Schema.Struct({}),
    success: O8ComputerUseSnapshot,
    error: ComputerUseRpcError,
    stream: true,
  }),
  Rpc.make(O8_COMPUTER_USE_WS_METHODS.updateSettings, {
    payload: O8ComputerUseUpdateInput,
    success: O8ComputerUseSnapshot,
    error: ComputerUseRpcError,
  }),
  Rpc.make(O8_COMPUTER_USE_WS_METHODS.launchChrome, {
    payload: Schema.Struct({}),
    success: O8ComputerUseSnapshot,
    error: ComputerUseRpcError,
  }),
  Rpc.make(O8_COMPUTER_USE_WS_METHODS.stopChrome, {
    payload: Schema.Struct({}),
    success: O8ComputerUseSnapshot,
    error: ComputerUseRpcError,
  }),
] as const;

// These name a program on this computer and start it, which is more than a setting.
export const O8_COMPUTER_USE_CLIENT_GUARDED_RPC_SCOPES = {
  [O8_COMPUTER_USE_WS_METHODS.updateSettings]: AuthTerminalOperateScope,
  [O8_COMPUTER_USE_WS_METHODS.launchChrome]: AuthTerminalOperateScope,
  [O8_COMPUTER_USE_WS_METHODS.stopChrome]: AuthTerminalOperateScope,
} as const;

export const O8_COMPUTER_USE_RPC_SCOPES = {
  ...O8_COMPUTER_USE_CLIENT_GUARDED_RPC_SCOPES,
  [O8_COMPUTER_USE_WS_METHODS.subscribe]: AuthOrchestrationReadScope,
} as const;
