/**
 * What oper8's start page needs beyond the chat list: the next step from every brief, and what an
 * agent said when it finished.
 */
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";

import { AuthOrchestrationReadScope, EnvironmentAuthorizationError } from "./auth.ts";
import { IsoDateTime, RunId, ThreadId } from "./baseSchemas.ts";

/** What a chat's brief says comes next, or is being done now. */
export const O8NextStep = Schema.Struct({
  threadId: ThreadId,
  text: Schema.String,
  /** When the brief was written. */
  at: IsoDateTime,
});
export type O8NextStep = typeof O8NextStep.Type;

/** The chats with a step left, the newest brief first. */
export const O8NextSteps = Schema.Struct({ steps: Schema.Array(O8NextStep) });
export type O8NextSteps = typeof O8NextSteps.Type;

export const O8ResultInput = Schema.Struct({ threadId: ThreadId, runId: RunId });
export type O8ResultInput = typeof O8ResultInput.Type;

/** The first words of a run's last reply as plain text; null when it said nothing. */
export const O8Result = Schema.Struct({ text: Schema.NullOr(Schema.String) });
export type O8Result = typeof O8Result.Type;

export class O8StartPageError extends Schema.TaggedError<O8StartPageError>()("O8StartPageError", {
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return "The reply could not be read.";
  }
}

export const O8_START_PAGE_WS_METHODS = {
  nextSteps: "o8StartPage.nextSteps",
  result: "o8StartPage.result",
} as const;

const RpcError = Schema.Union([O8StartPageError, EnvironmentAuthorizationError]);

export const O8StartPageRpcs = [
  Rpc.make(O8_START_PAGE_WS_METHODS.nextSteps, {
    payload: Schema.Struct({}),
    success: O8NextSteps,
    error: RpcError,
    stream: true,
  }),
  Rpc.make(O8_START_PAGE_WS_METHODS.result, {
    payload: O8ResultInput,
    success: O8Result,
    error: RpcError,
  }),
] as const;

export const O8_START_PAGE_RPC_SCOPES = {
  [O8_START_PAGE_WS_METHODS.nextSteps]: AuthOrchestrationReadScope,
  [O8_START_PAGE_WS_METHODS.result]: AuthOrchestrationReadScope,
} as const;
