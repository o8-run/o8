/**
 * Which projects an app outside oper8 can see once it is connected over MCP. Applies to every such
 * app alike, because one that connects may share its connection with others.
 */
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";

import {
  AuthAccessReadScope,
  AuthAccessWriteScope,
  EnvironmentAuthorizationError,
} from "./auth.ts";
import { ProjectId, TrimmedNonEmptyString } from "./baseSchemas.ts";

export const O8OutsideApps = Schema.Struct({
  /** Null is every project. An empty list is none. */
  projects: Schema.NullOr(Schema.Array(ProjectId)),
});
export type O8OutsideApps = typeof O8OutsideApps.Type;

export class O8OutsideAppsError extends Schema.TaggedError<O8OutsideAppsError>()(
  "O8OutsideAppsError",
  { message: TrimmedNonEmptyString },
) {}

export const O8_OUTSIDE_APPS_WS_METHODS = {
  subscribe: "o8OutsideApps.subscribe",
  update: "o8OutsideApps.update",
} as const;

const OutsideAppsRpcError = Schema.Union([O8OutsideAppsError, EnvironmentAuthorizationError]);

export const O8OutsideAppsRpcs = [
  Rpc.make(O8_OUTSIDE_APPS_WS_METHODS.subscribe, {
    payload: Schema.Struct({}),
    success: O8OutsideApps,
    error: OutsideAppsRpcError,
    stream: true,
  }),
  Rpc.make(O8_OUTSIDE_APPS_WS_METHODS.update, {
    payload: O8OutsideApps,
    success: O8OutsideApps,
    error: OutsideAppsRpcError,
  }),
] as const;

export const O8_OUTSIDE_APPS_CLIENT_GUARDED_RPC_SCOPES = {
  [O8_OUTSIDE_APPS_WS_METHODS.update]: AuthAccessWriteScope,
} as const;

export const O8_OUTSIDE_APPS_RPC_SCOPES = {
  ...O8_OUTSIDE_APPS_CLIENT_GUARDED_RPC_SCOPES,
  [O8_OUTSIDE_APPS_WS_METHODS.subscribe]: AuthAccessReadScope,
} as const;
