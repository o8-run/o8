import { O8ChoiceMade } from "@oper8/contracts/o8Choices";
import { OrchestratorMcpFailure } from "@oper8/contracts/orchestratorMcp";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";

import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../mcp/McpToolAccess.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ChoiceService from "./ChoiceService.ts";

const { fields } = O8ChoiceMade;

const Choice = Schema.Struct({
  title: fields.title.annotate({ description: 'What was open, like "Order of the list".' }),
  picked: fields.picked.annotate({ description: "What you went with, in a few words." }),
  others: fields.others.annotate({
    description: "What you could just as well have done, each in a few words.",
  }),
  why: Schema.optionalKey(
    Schema.String.check(Schema.isMaxLength(160)).annotate({
      description: "One short sentence, only when it isn't plain.",
    }),
  ),
});

const ChoicesTool = Tool.make("o8_choices", {
  description:
    "List the taste calls you made in this turn that the user didn't ask for: wording, tone, length, layout, order, defaults, names people see, or a check you added after a correction. They show under your reply with what else you considered, and a tap switches one. Right before your final reply, once per turn.",
  parameters: Schema.Struct({ choices: Schema.Array(Choice).check(Schema.isMaxLength(5)) }),
  success: Schema.Struct({ shown: Schema.String }),
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    ChoiceService.ChoiceService,
  ],
})
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const O8ChoicesToolkit = Toolkit.make(ChoicesTool);

const invalid = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });

export const layerHandlers = McpToolAccess.toLayer(O8ChoicesToolkit, {
  o8_choices: McpToolAccess.actsAsCaller(({ choices }) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const { thread } = yield* McpInvocationContext.requireThreadScope(scope, "This tool");
      if (thread.subagent === true) {
        return yield* invalid(
          "Nobody reads a child's list. Put your choices in your final report; the chat that started you lists them.",
        );
      }
      const service = yield* ChoiceService.ChoiceService;
      yield* service
        .list({
          threadId: thread.threadId,
          choices: choices.map((choice) => ({ ...choice, why: choice.why?.trim() || null })),
        })
        .pipe(Effect.mapError(({ message }) => invalid(message)));
      return { shown: "They show under your reply. Don't repeat them in it." };
    }),
  ),
});
