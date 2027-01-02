/**
 * oper8's "undo send": for a moment after a message goes out, its owner can take it back. The agent
 * stops, the message leaves the chat, and the client puts the text back in the message box.
 */
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";

import { AuthOrchestrationOperateScope, EnvironmentAuthorizationError } from "./auth.ts";
import { MessageId, ThreadId } from "./baseSchemas.ts";

export const O8UndoSendInput = Schema.Struct({ threadId: ThreadId, messageId: MessageId });
export type O8UndoSendInput = typeof O8UndoSendInput.Type;

export const O8UndoSendResult = Schema.Struct({
  /** False when the agent stopped but its provider can't forget a message it already read. */
  removed: Schema.Boolean,
});
export type O8UndoSendResult = typeof O8UndoSendResult.Type;

export class O8UndoSendError extends Schema.TaggedError<O8UndoSendError>()("O8UndoSendError", {
  message: Schema.String,
}) {}

export const O8_UNDO_SEND_WS_METHODS = { undo: "o8UndoSend.undo" } as const;

export const O8UndoSendRpcs = [
  Rpc.make(O8_UNDO_SEND_WS_METHODS.undo, {
    payload: O8UndoSendInput,
    success: O8UndoSendResult,
    error: Schema.Union([O8UndoSendError, EnvironmentAuthorizationError]),
  }),
] as const;

/** Clients check these before offering the action; the server checks every request. */
export const O8_UNDO_SEND_CLIENT_GUARDED_RPC_SCOPES = {
  [O8_UNDO_SEND_WS_METHODS.undo]: AuthOrchestrationOperateScope,
} as const;

export const O8_UNDO_SEND_RPC_SCOPES = O8_UNDO_SEND_CLIENT_GUARDED_RPC_SCOPES;
