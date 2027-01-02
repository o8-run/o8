import type { O8LimitsError } from "@oper8/contracts/o8Limits";
import { OrchestratorMcpFailure } from "@oper8/contracts/orchestratorMcp";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";

import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../mcp/McpToolAccess.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as LimitsService from "./LimitsService.ts";

const HoldJobTool = Tool.make("o8_hold_job", {
  description:
    "Hold a heavy job until the plan has room: after the reset when limits are low, or sooner when plenty would go unused. It then runs in this chat by itself, and the user can stop it or start it early on the Scheduled page. Use it when `<o8_limits>` says to, or when the user says a job can wait for room. The result tells you when nothing was held because there is room now.",
  parameters: Schema.Struct({
    title: Schema.NonEmptyString.pipe(Schema.check(Schema.isMaxLength(80))),
    prompt: Schema.NonEmptyString.pipe(Schema.check(Schema.isMaxLength(8_000))).annotate({
      description: "The whole job, so it can be done later without asking anything.",
    }),
  }),
  success: Schema.Struct({
    held: Schema.Boolean,
    startsAt: Schema.optionalKey(Schema.String),
    scheduledTaskId: Schema.optionalKey(Schema.String),
    why: Schema.optionalKey(Schema.String),
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    LimitsService.LimitsService,
  ],
})
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const O8LimitsToolkit = Toolkit.make(HoldJobTool);

const invalid = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });

export const layerHandlers = McpToolAccess.toLayer(O8LimitsToolkit, {
  // A held job starts long after its caller, with nothing to carry a link.
  o8_hold_job: McpToolAccess.startsThreads(
    () => ({}),
    ({ title, prompt }, { runtimeMode, interactionMode }) =>
      Effect.gen(function* () {
        const scope = yield* McpInvocationContext.McpInvocationContext;
        const { thread } = yield* McpInvocationContext.requireThreadScope(scope, "This tool");
        if (thread.subagent === true) {
          return yield* invalid("Only the chat that started you can hold a job. Report to it.");
        }
        const service = yield* LimitsService.LimitsService;
        return yield* service
          .hold({ threadId: thread.threadId, title, prompt, runtimeMode, interactionMode })
          .pipe(Effect.mapError((error: O8LimitsError) => invalid(error.message)));
      }),
    { refused: "hold jobs in this environment" },
  ),
});
