import { OrchestratorMcpFailure } from "@oper8/contracts/orchestratorMcp";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";

import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../mcp/McpToolAccess.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as BotService from "./BotService.ts";

const botDependencies = [
  McpInvocationContext.McpInvocationContext,
  ThreadManagementService.ThreadManagementService,
  BotService.BotService,
];

const O8BotMemoryTool = Tool.make("o8_bot_memory", {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: botDependencies,
  description:
    "Read this bot's saved memories a page at a time. User-authored facts appear first and cannot be changed by the bot.",
  parameters: Schema.Struct({
    offset: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  }),
  success: Schema.Struct({
    memories: Schema.Array(
      Schema.Struct({
        id: Schema.String,
        owner: Schema.String,
        text: Schema.String,
        inContext: Schema.Boolean,
      }),
    ),
    nextOffset: Schema.NullOr(Schema.Number),
  }),
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);

const O8BotRememberTool = Tool.make("o8_bot_remember", {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: botDependencies,
  description:
    "Save a durable fact for this bot (max 200 facts). Use a stable id when updating an existing bot fact. Never store secrets. User-owned facts cannot be modified.",
  parameters: Schema.Struct({
    id: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120))),
    text: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(2_000)),
  }),
  success: Schema.Struct({
    id: Schema.String,
    owner: Schema.String,
    text: Schema.String,
  }),
})
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const O8BotForgetTool = Tool.make("o8_bot_forget", {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: botDependencies,
  description:
    "Delete one of this bot's memories by id. User-owned memories cannot be removed by the bot.",
  parameters: Schema.Struct({
    id: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120)),
  }),
  success: Schema.Struct({
    deleted: Schema.Boolean,
  }),
}).annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const O8BotHistorySearchTool = Tool.make("o8_bot_history_search", {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: botDependencies,
  description:
    "Search this bot's full permanent conversation history, including messages outside the active context window.",
  parameters: Schema.Struct({
    query: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)),
  }),
  success: Schema.Struct({
    matches: Schema.Array(
      Schema.Struct({
        messageId: Schema.String,
        excerpt: Schema.String,
      }),
    ),
  }),
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);

const O8BotAssignTool = Tool.make("o8_bot_assign", {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: botDependencies,
  description:
    "Dispatch a background run for this bot in its own thread. When finished, blocked, or needing user input, the result wakes this permanent bot chat.",
  parameters: Schema.Struct({
    title: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120)),
    description: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(50_000)),
    fallbackOnFailure: Schema.optionalKey(Schema.Boolean),
  }),
  success: Schema.Struct({
    id: Schema.String,
    runThreadId: Schema.String,
    status: Schema.String,
  }),
})
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const O8BotToolkit = Toolkit.make(
  O8BotMemoryTool,
  O8BotRememberTool,
  O8BotForgetTool,
  O8BotHistorySearchTool,
  O8BotAssignTool,
);

const requireCallerBot = Effect.gen(function* () {
  const scope = yield* McpInvocationContext.McpInvocationContext;
  if (scope.thread === undefined) {
    return yield* new OrchestratorMcpFailure({
      code: "invalid_request",
      message: "Bot tools can only be called from inside a bot's permanent thread.",
    });
  }
  const bots = yield* BotService.BotService;
  const bot = yield* bots
    .getBotByThreadId(scope.thread.threadId)
    .pipe(
      Effect.mapError(
        (error) => new OrchestratorMcpFailure({ code: "invalid_request", message: error.message }),
      ),
    );
  if (bot === null) {
    return yield* new OrchestratorMcpFailure({
      code: "invalid_request",
      message: "This thread is not a bot conversation.",
    });
  }
  return { bots, bot };
});

const mapBotError = <A, R>(effect: Effect.Effect<A, { readonly message: string }, R>) =>
  effect.pipe(
    Effect.mapError(
      (error) => new OrchestratorMcpFailure({ code: "invalid_request", message: error.message }),
    ),
  );

export const layerHandlers = McpToolAccess.toLayer(O8BotToolkit, {
  o8_bot_memory: McpToolAccess.reads(({ offset }) =>
    Effect.gen(function* () {
      const { bots, bot } = yield* requireCallerBot;
      const page = yield* mapBotError(bots.listMemories(bot.id, offset ?? 0));
      return {
        memories: page.memories.map((m) => ({
          id: m.id,
          owner: m.owner,
          text: m.text,
          inContext: m.inContext,
        })),
        nextOffset: page.nextOffset,
      };
    }),
  ),
  o8_bot_remember: McpToolAccess.actsAsCaller(({ id, text }) =>
    Effect.gen(function* () {
      const { bots, bot } = yield* requireCallerBot;
      if (bot.memoryMode === "managed_by_agent") {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "This bot's memory is managed by the agent, not oper8.",
        });
      }
      const saved = yield* mapBotError(
        bots.upsertMemory({
          botId: bot.id,
          ...(id === undefined ? {} : { id }),
          text,
          owner: "bot",
        }),
      );
      return { id: saved.id, owner: saved.owner, text: saved.text };
    }),
  ),
  o8_bot_forget: McpToolAccess.actsAsCaller(({ id }) =>
    Effect.gen(function* () {
      const { bots, bot } = yield* requireCallerBot;
      return yield* mapBotError(bots.deleteMemory({ botId: bot.id, id, actor: "bot" }));
    }),
  ),
  o8_bot_history_search: McpToolAccess.reads(({ query }) =>
    Effect.gen(function* () {
      const { bots, bot } = yield* requireCallerBot;
      const matches = yield* mapBotError(bots.searchHistory({ botId: bot.id, query }));
      return { matches };
    }),
  ),
  // A background run is a new chat that works on its own, so it needs what starting one needs.
  o8_bot_assign: McpToolAccess.startsThreads(
    () => ({ interactionMode: "default" as const }),
    ({ title, description, fallbackOnFailure }, { runtimeMode }) =>
      Effect.gen(function* () {
        const { bots, bot } = yield* requireCallerBot;
        const run = yield* mapBotError(
          bots.assignBackgroundRun({
            botId: bot.id,
            callerRuntimeMode: runtimeMode,
            title,
            description,
            ...(fallbackOnFailure === undefined ? {} : { fallbackOnFailure }),
          }),
        );
        return {
          id: run.id,
          runThreadId: String(run.runThreadId),
          status: run.status,
        };
      }),
    { refused: "start bot runs here" },
  ),
});
