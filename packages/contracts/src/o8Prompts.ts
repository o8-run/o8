/** Everything a person wrote in one chat, short enough to jump around by. Read when someone looks. */
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";

import { AuthOrchestrationReadScope, EnvironmentAuthorizationError } from "./auth.ts";
import { MessageId, ThreadId } from "./baseSchemas.ts";

export const O8Prompt = Schema.Struct({
  messageId: MessageId,
  /** One line of plain words; empty when the message held only files. */
  line: Schema.String,
});
export type O8Prompt = typeof O8Prompt.Type;

export const O8PromptsInput = Schema.Struct({ threadId: ThreadId });
export type O8PromptsInput = typeof O8PromptsInput.Type;

/** Oldest first. */
export const O8PromptsList = Schema.Struct({ prompts: Schema.Array(O8Prompt) });
export type O8PromptsList = typeof O8PromptsList.Type;

export class O8PromptsError extends Schema.TaggedError<O8PromptsError>()("O8PromptsError", {
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return "The messages of this chat could not be listed.";
  }
}

export const O8_PROMPTS_WS_METHODS = { list: "o8Prompts.list" } as const;

export const O8PromptsRpcs = [
  Rpc.make(O8_PROMPTS_WS_METHODS.list, {
    payload: O8PromptsInput,
    success: O8PromptsList,
    error: Schema.Union([O8PromptsError, EnvironmentAuthorizationError]),
  }),
] as const;

export const O8_PROMPTS_RPC_SCOPES = {
  [O8_PROMPTS_WS_METHODS.list]: AuthOrchestrationReadScope,
} as const;
