import { OrchestratorMcpFailure } from "@oper8/contracts/orchestratorMcp";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";

import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../mcp/McpToolAccess.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import {
  fableBackAt,
  fablePrompt,
  MAX_BRIEF_CHARS,
  MAX_PIECES_CHARS,
  pickFable,
  readFableReply,
} from "./fableBrief.ts";

const Text = (maxLength: number) =>
  Schema.NonEmptyString.pipe(Schema.check(Schema.isMaxLength(maxLength)));

const AskFableTool = Tool.make("o8_ask_fable", {
  description:
    "Ask Fable, the strongest Claude model, to settle one hard question from a short brief. It sees only what you send, so it costs a small part of a turn in this chat. Use it when you are the one doing the work and a call is hard: a design that is costly to change later, two good answers, a plan before a long build, or two failed tries at the same bug. Not for facts you can look up, code to write, or small choices. It is advice: check it against what you know, and tell the user in one line when it changed what you do.",
  parameters: Schema.Struct({
    question: Text(2_000).annotate({ description: "The one decision, as a question." }),
    brief: Text(MAX_BRIEF_CHARS).annotate({
      description:
        "What it has to know: the goal, what is true now, the limits, what was tried and what happened, the choices. Facts with numbers. Leave out which choice you prefer.",
    }),
    pieces: Schema.optionalKey(
      Schema.Array(Schema.Struct({ name: Text(200), text: Text(MAX_PIECES_CHARS) })).pipe(
        Schema.check(Schema.isMaxLength(8)),
      ),
    ).annotate({
      description:
        "Code, logs or text the answer hangs on, copied exactly. Always the real code, never your summary, for sign-in, security, payments, stored data and database changes. No keys or passwords.",
    }),
  }),
  success: Schema.Struct({
    model: Schema.String,
    answer: Schema.optionalKey(Schema.String),
    needs: Schema.optionalKey(Schema.String).annotate({
      description: "It could not answer without this. Ask again with it in `pieces`.",
    }),
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    FileSystem.FileSystem,
    McpInvocationContext.McpInvocationContext,
    ProviderRegistry.ProviderRegistry,
    TextGeneration.TextGeneration,
    ThreadManagementService.ThreadManagementService,
  ],
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const O8FableToolkit = Toolkit.make(AskFableTool);

const isFailure = Schema.is(OrchestratorMcpFailure);
const invalid = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });

export const layerHandlers = McpToolAccess.toLayer(O8FableToolkit, {
  o8_ask_fable: McpToolAccess.actsAsCaller(({ question, brief, pieces = [] }) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const { thread } = yield* McpInvocationContext.requireThreadScope(scope, "This tool");
      const threads = yield* ThreadManagementService.ThreadManagementService;
      const own = (yield* threads
        .getThreadShell(thread.threadId)
        .pipe(Effect.orElseSucceed(() => null)))?.modelSelection;
      if (own?.model.startsWith("claude-fable-") === true) {
        return yield* invalid("You are Fable. Decide it yourself.");
      }
      if (pieces.reduce((sum, { text }) => sum + text.length, 0) > MAX_PIECES_CHARS) {
        return yield* invalid(
          `The pieces are over ${MAX_PIECES_CHARS} characters together. Send only the parts the answer hangs on.`,
        );
      }
      const providers = yield* (yield* ProviderRegistry.ProviderRegistry).getProviders;
      const seat = pickFable(providers, own?.instanceId);
      if (seat === null) {
        return yield* invalid("No account here has Fable. Decide it yourself.");
      }
      const backAt = fableBackAt(seat.provider, yield* Clock.currentTimeMillis);
      if (backAt !== null) {
        const time = DateTime.formatLocal(DateTime.makeUnsafe(backAt), {
          locale: "en-US",
          weekday: "short",
          hour: "numeric",
          minute: "2-digit",
        });
        return yield* invalid(
          `Fable's limit is nearly used up until ${time}. Decide it yourself, and say that Fable did not look at it.`,
        );
      }
      const fs = yield* FileSystem.FileSystem;
      const text = yield* TextGeneration.TextGeneration;
      // The empty folder keeps every checkout's own instructions out of the question.
      const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "o8-ask-fable-" });
      const reply = yield* text.generateTranscriptionPostProcessing({
        cwd,
        prompt: fablePrompt({ question, brief, pieces }),
        modelSelection: {
          instanceId: seat.provider.instanceId,
          model: seat.model,
          options: [{ id: "effort", value: "high" }],
        },
        responseTimeout: "12 minutes",
      });
      return { model: seat.model, ...readFableReply(reply.transcription) };
    }).pipe(
      Effect.scoped,
      Effect.mapError((error) =>
        isFailure(error)
          ? error
          : invalid(`Fable did not answer: ${error.message}. Decide it yourself.`),
      ),
    ),
  ),
});
