import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { AuthOrchestrationOperateScope, EnvironmentAuthorizationError } from "./auth.ts";
import { TrimmedNonEmptyString } from "./baseSchemas.ts";

export const O8NotesSaveMediaInput = Schema.Struct({
  cwd: TrimmedNonEmptyString,
  attachmentId: TrimmedNonEmptyString,
  fileName: Schema.optional(TrimmedNonEmptyString),
});
export type O8NotesSaveMediaInput = typeof O8NotesSaveMediaInput.Type;

export const O8NotesSaveMediaResult = Schema.Struct({
  relativePath: TrimmedNonEmptyString,
  fileName: TrimmedNonEmptyString,
});
export type O8NotesSaveMediaResult = typeof O8NotesSaveMediaResult.Type;

export class O8NotesError extends Schema.TaggedError<O8NotesError>()("O8NotesError", {
  message: TrimmedNonEmptyString,
}) {}

export const O8_NOTES_WS_METHODS = {
  saveMedia: "o8Notes.saveMedia",
} as const;

const O8NotesRpcError = Schema.Union([O8NotesError, EnvironmentAuthorizationError]);

export const O8NotesRpcs = [
  Rpc.make(O8_NOTES_WS_METHODS.saveMedia, {
    payload: O8NotesSaveMediaInput,
    success: O8NotesSaveMediaResult,
    error: O8NotesRpcError,
  }),
] as const;

export const O8_NOTES_CLIENT_GUARDED_RPC_SCOPES = {
  [O8_NOTES_WS_METHODS.saveMedia]: AuthOrchestrationOperateScope,
} as const;

export const O8_NOTES_RPC_SCOPES = {
  [O8_NOTES_WS_METHODS.saveMedia]: AuthOrchestrationOperateScope,
} as const;
