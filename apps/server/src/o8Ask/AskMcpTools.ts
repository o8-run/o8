import { type O8Ask, O8AskAction, type O8AskError } from "@oper8/contracts/o8Ask";
import { OrchestratorMcpFailure } from "@oper8/contracts/orchestratorMcp";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";

import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../mcp/McpToolAccess.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as AskService from "./AskService.ts";

const { fields } = O8AskAction;

const Action = Schema.Struct({
  title: fields.title.annotate({ description: 'The action, like "Merge #12 into main".' }),
  does: fields.does.annotate({
    description: "What happens, in one or two short, plain sentences.",
  }),
  reach: fields.reach.annotate({
    description:
      "here: only this computer. outside: others can see it. access: someone gets into something. spend: costs money.",
  }),
  seenBy: fields.seenBy.annotate({ description: "Who sees or feels it, in a few words." }),
  undo: fields.undo.annotate({
    description:
      "Whether it can be taken back, and in one short sentence how or why not. Never possible for what people may have read or received: a message, post, email, invitation or public release.",
  }),
  notChecked: Schema.optionalKey(
    fields.notChecked.annotate({
      description: "What you did not check, in one short sentence. Be honest.",
    }),
  ),
  replyTo: fields.replyTo.annotate({
    description:
      "For an action that answers, quotes or forwards what someone wrote: who wrote it, their whole text word for word, and its http(s) link. The card shows it, so the person decides without looking it up.",
  }),
});

const Shown = Schema.Struct({
  askId: Schema.String,
  title: Schema.String,
  status: Schema.String,
});

const shown = (ask: O8Ask): typeof Shown.Type => ({
  askId: ask.id,
  title: ask.action.title,
  status: ask.status,
});

const common = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    AskService.AskService,
  ],
};

const AskTool = Tool.make("o8_ask", {
  ...common,
  description:
    "Get the person's yes before anything others can see or that can't be taken back: install or restart an app, push to a shared branch such as main, merge, release, deploy, post, send, invite, spend, delete what you didn't make. One entry per action: each yes covers that one, once. Returns at once. A result of allowed: go ahead now. waiting: the answer arrives as a message; until then do other work or end your turn. Not needed for your own work branch and its pull request, for exactly what the person just told you to do, or for what they gave standing permission.",
  parameters: Schema.Struct({
    actions: Schema.Array(Action).check(Schema.isMinLength(1), Schema.isMaxLength(5)),
  }),
  success: Schema.Struct({ asks: Schema.Array(Shown) }),
})
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const ReportTool = Tool.make("o8_ask_report", {
  ...common,
  description:
    "Say what came of an ask, right after you did it: it becomes the person's receipt. Withdraw one that is no longer needed.",
  parameters: Schema.Struct({
    askId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(100)),
    outcome: Schema.Literals(["done", "failed", "undone", "withdrawn"]),
    result: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(400)).annotate({
      description: "What happened, with the link or number that proves it.",
    }),
  }),
  success: Shown,
})
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const O8AskToolkit = Toolkit.make(AskTool, ReportTool);

const invalid = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });
const asFailure = (error: O8AskError) => invalid(error.message);

const askingThread = Effect.gen(function* () {
  const scope = yield* McpInvocationContext.McpInvocationContext;
  const { thread } = yield* McpInvocationContext.requireThreadScope(scope, "This tool");
  if (thread.subagent === true) {
    return yield* invalid(
      "Nobody reads a child's cards. Put what needs a yes in your final report, and the chat that started you asks.",
    );
  }
  return thread.threadId;
});

export const layerHandlers = McpToolAccess.toLayer(O8AskToolkit, {
  o8_ask: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const threadId = yield* askingThread;
      const service = yield* AskService.AskService;
      const asks = yield* service
        .ask({
          threadId,
          actions: input.actions.map((action) => ({
            ...action,
            notChecked: action.notChecked ?? null,
          })),
        })
        .pipe(Effect.mapError(asFailure));
      return { asks: asks.map(shown) };
    }),
  ),
  o8_ask_report: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const threadId = yield* askingThread;
      const service = yield* AskService.AskService;
      return shown(yield* service.report({ threadId, ...input }).pipe(Effect.mapError(asFailure)));
    }),
  ),
});
