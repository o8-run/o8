/** What a finished run came to, in numbers. Read once, when a notice is about to say so. */
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";

import { AuthOrchestrationReadScope, EnvironmentAuthorizationError } from "./auth.ts";
import { NonNegativeInt, RunId, ThreadId } from "./baseSchemas.ts";

export const O8RunStoryInput = Schema.Struct({ threadId: ThreadId, runId: RunId });
export type O8RunStoryInput = typeof O8RunStoryInput.Type;

export const O8RunStory = Schema.Struct({
  /** Null when the run changed no files. */
  changes: Schema.NullOr(
    Schema.Struct({ files: NonNegativeInt, additions: NonNegativeInt, deletions: NonNegativeInt }),
  ),
  /** The run's last test run, by its own summary line. */
  tests: Schema.NullOr(Schema.Struct({ passed: NonNegativeInt, failed: NonNegativeInt })),
});
export type O8RunStory = typeof O8RunStory.Type;

export class O8RunStoryError extends Schema.TaggedError<O8RunStoryError>()("O8RunStoryError", {
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return "What this run changed could not be read.";
  }
}

export const O8_RUN_STORY_WS_METHODS = { read: "o8RunStory.read" } as const;

export const O8RunStoryRpcs = [
  Rpc.make(O8_RUN_STORY_WS_METHODS.read, {
    payload: O8RunStoryInput,
    success: O8RunStory,
    error: Schema.Union([O8RunStoryError, EnvironmentAuthorizationError]),
  }),
] as const;

export const O8_RUN_STORY_RPC_SCOPES = {
  [O8_RUN_STORY_WS_METHODS.read]: AuthOrchestrationReadScope,
} as const;
