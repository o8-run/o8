import { type O8BriefError, O8BriefPage, type O8BriefView } from "@oper8/contracts/o8Brief";
import { OrchestratorMcpFailure } from "@oper8/contracts/orchestratorMcp";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";

import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../mcp/McpToolAccess.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as BriefService from "./BriefService.ts";
import { pageText } from "./briefRules.ts";

const { fields } = O8BriefPage;

const Page = Schema.Struct({
  goal: fields.goal.annotate({ description: "What this chat is for, in one plain sentence." }),
  now: fields.now.annotate({
    description: "What is true now and was checked: what exists, where it is, what state it is in.",
  }),
  rules: fields.rules.annotate({
    description:
      "What the user decided that holds for all of this work, each in their own words. An order for one step is not a rule: it belongs in `left`.",
  }),
  left: fields.left.annotate({ description: "The steps, in order. One is `now`." }),
  proof: fields.proof.annotate({
    description:
      "What you ran or saw that shows it works, as a result in plain words, not as a command.",
  }),
});

const common = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    BriefService.BriefService,
  ],
};

const BriefTool = Tool.make("o8_brief", {
  ...common,
  description:
    "This chat's brief: one page the user reads instead of the chat, and that a fresh chat carries on from. Send `page` to write it; it replaces the last one. Without `page` it returns the page as it is. Plain, short lines a newcomer understands: names, paths and numbers, no story of how it got there.",
  parameters: Schema.Struct({ page: Schema.optionalKey(Page) }),
  success: Schema.Struct({ brief: Schema.String }),
})
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const CarryOnTool = Tool.make("o8_brief_carry_on", {
  ...common,
  description:
    "Start a fresh chat that carries this work on from the brief, in the same folder, without this chat's history. Only when the user asks to start fresh. Bring the brief up to date first, in the same turn, with nothing of yours left running and no question open. Waiting messages, schedules, held jobs, open pull requests and issues move along. Then end your turn: this chat settles and the fresh one works on.",
  parameters: Tool.EmptyParams,
  success: Schema.Struct({
    threadId: Schema.String,
    /** Only when something could not move. */
    stayedBehind: Schema.optionalKey(Schema.Array(Schema.String)),
  }),
})
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const O8BriefToolkit = Toolkit.make(BriefTool, CarryOnTool);

const invalid = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });
const asFailure = (error: O8BriefError) => invalid(error.message);

const callingThread = Effect.gen(function* () {
  const scope = yield* McpInvocationContext.McpInvocationContext;
  const { thread } = yield* McpInvocationContext.requireThreadScope(scope, "This tool");
  return thread.subagent === true
    ? yield* invalid("The brief belongs to the chat that started you. Report to it instead.")
    : thread.threadId;
});

const shown = ({ brief }: O8BriefView) => ({
  brief: brief === null ? "This chat has no brief yet." : pageText(brief),
});

export const layerHandlers = McpToolAccess.toLayer(O8BriefToolkit, {
  o8_brief: McpToolAccess.actsAsCaller(({ page }) =>
    Effect.gen(function* () {
      const threadId = yield* callingThread;
      const service = yield* BriefService.BriefService;
      if (page === undefined) return shown(yield* service.read(threadId));
      const { brief } = yield* service.write({ threadId, page }).pipe(Effect.mapError(asFailure));
      const struck = brief?.rules.filter(({ struckAt }) => struckAt !== null) ?? [];
      return {
        brief: [
          "Saved.",
          ...(struck.length === 0
            ? []
            : [`Struck by the user, don't follow: ${struck.map(({ text }) => text).join(" | ")}`]),
        ].join(" "),
      };
    }),
  ),
  // The fresh chat keeps this one's modes, so only the person carries on work a link started.
  o8_brief_carry_on: McpToolAccess.startsThreads(
    () => ({}),
    () =>
      Effect.gen(function* () {
        const threadId = yield* callingThread;
        const service = yield* BriefService.BriefService;
        const fresh = yield* service
          .carryOn({ threadId, byOwnAgent: true })
          .pipe(Effect.mapError(asFailure));
        return {
          threadId: fresh.threadId,
          ...(fresh.stayed.length === 0 ? {} : { stayedBehind: fresh.stayed }),
        };
      }),
    { refused: "start a fresh chat here" },
  ),
});
