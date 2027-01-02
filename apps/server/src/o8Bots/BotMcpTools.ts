import { ProjectId, ThreadId } from "@oper8/contracts/baseSchemas";
import { type O8Bot, O8BotFace } from "@oper8/contracts/o8Bots";
import { OrchestratorMcpFailure } from "@oper8/contracts/orchestratorMcp";
import { RuntimeMode } from "@oper8/contracts/providerPolicy";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";

import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../mcp/McpToolAccess.ts";
import { resolveRuntimeMode } from "../mcp/delegatedTaskModes.ts";
import { DispatchModeLimit } from "../orchestration-v2/DispatchModeLimit.ts";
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

const BotName = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(80));
const BotAbout = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)).annotate({
  description: "What it is for, in one plain line for the user.",
});
const BotInstructions = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(20_000));

const BotFace = Schema.optional(O8BotFace).annotate({
  description: "The shape of its face, when the user names one. Left out, its job picks it.",
});

const O8BotCreateTool = Tool.make("o8_bot_create", {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: botDependencies,
  description:
    "Make a bot, only when the user asks for one: an assistant with a chat, memory, schedule and page of its own. It starts with this chat's project, model and access unless told otherwise. Send its chat a message to set it going.",
  parameters: Schema.Struct({
    name: BotName,
    about: BotAbout,
    instructions: BotInstructions,
    chatId: Schema.optional(ThreadId).annotate({
      description:
        "An existing chat that becomes the bot, with all it knows, its schedules, project, model and access.",
    }),
    projectId: Schema.optional(ProjectId),
    runtimeMode: Schema.optional(RuntimeMode),
    face: BotFace,
  }),
  success: Schema.Struct({
    botId: Schema.String,
    handle: Schema.String,
    threadId: Schema.String,
  }),
})
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const O8BotUpdateTool = Tool.make("o8_bot_update", {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: botDependencies,
  description:
    "Rename a bot, or change what it is for or what it may do, when the user asks. Only the fields given change.",
  parameters: Schema.Struct({
    chatId: Schema.optional(ThreadId).annotate({
      description: "The bot's own chat. Omit in that chat.",
    }),
    name: Schema.optional(BotName),
    about: Schema.optional(BotAbout),
    instructions: Schema.optional(BotInstructions).annotate({
      description: "Replaces all of them. A bot can't change its own.",
    }),
    runtimeMode: Schema.optional(RuntimeMode).annotate({
      description: "Its access, never above yours. A bot can't change its own.",
    }),
    face: BotFace,
  }),
  success: Schema.Struct({ name: Schema.String, handle: Schema.String }),
})
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const O8BotToolkit = Toolkit.make(
  O8BotCreateTool,
  O8BotUpdateTool,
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

const readChat = Effect.fn("O8Bots.readChat")(function* (threadId: ThreadId | undefined) {
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const chat = threadId === undefined ? null : yield* mapBotError(threads.getThreadShell(threadId));
  if (chat !== null) return chat;
  return yield* new OrchestratorMcpFailure({
    code: "invalid_request",
    message: "A bot can only be made from a chat, and that one is not there.",
  });
});

const madeBot = ({ id, handle, threadId }: O8Bot) => ({ botId: id, handle, threadId });

const mapBotError = <A, R>(effect: Effect.Effect<A, { readonly message: string }, R>) =>
  effect.pipe(
    Effect.mapError(
      (error) => new OrchestratorMcpFailure({ code: "invalid_request", message: error.message }),
    ),
  );

export const layerHandlers = McpToolAccess.toLayer(O8BotToolkit, {
  o8_bot_create: McpToolAccess.either(
    ({ chatId }) => chatId !== undefined,
    // What a bot is told reaches its chat on every turn, so this needs what writing to it needs.
    McpToolAccess.writesThreads(
      ({ chatId }) => [chatId],
      ({ name, about, instructions, chatId, face }) =>
        Effect.gen(function* () {
          const bots = yield* BotService.BotService;
          const chat = yield* readChat(chatId);
          return madeBot(
            yield* mapBotError(
              bots.create({
                name,
                about,
                instructions,
                projectId: chat.projectId,
                existingThreadId: chat.id,
                ...(face === undefined ? {} : { face }),
              }),
            ),
          );
        }),
    ),
    // A bot is a chat that works on its own, so making one needs what starting a chat needs.
    McpToolAccess.startsThreads(
      ({ runtimeMode }) => ({ runtimeMode, interactionMode: "default" as const }),
      ({ name, about, instructions, projectId, face }, { runtimeMode }) =>
        Effect.gen(function* () {
          const { thread } = yield* McpInvocationContext.McpInvocationContext;
          const bots = yield* BotService.BotService;
          const chat = yield* readChat(thread?.threadId);
          return madeBot(
            yield* mapBotError(
              bots.create({
                name,
                about,
                instructions,
                projectId: projectId ?? chat.projectId,
                modelSelection: chat.modelSelection,
                runtimeMode,
                ...(face === undefined ? {} : { face }),
              }),
            ),
          );
        }),
      { refused: "make bots here" },
    ),
  ),
  o8_bot_update: McpToolAccess.writesThreads(
    ({ chatId }) => [chatId],
    ({ chatId, name, about, instructions, runtimeMode, face }) =>
      Effect.gen(function* () {
        const { thread } = yield* McpInvocationContext.McpInvocationContext;
        const bots = yield* BotService.BotService;
        const target = chatId ?? thread?.threadId;
        const bot = target === undefined ? null : yield* mapBotError(bots.getBotByThreadId(target));
        if (bot === null) {
          return yield* new OrchestratorMcpFailure({
            code: "invalid_request",
            message: "That chat is not a bot's.",
          });
        }
        if (instructions !== undefined && target === thread?.threadId) {
          return yield* new OrchestratorMcpFailure({
            code: "invalid_request",
            message:
              "A bot can't change its own instructions. Keep what the user said with o8_bot_remember, or ask them to change it in Bot settings.",
          });
        }
        if (runtimeMode !== undefined) {
          if (target === thread?.threadId) {
            return yield* new OrchestratorMcpFailure({
              code: "invalid_request",
              message:
                "A bot can't change its own access. The user changes it in Bot settings, or asks another chat to.",
            });
          }
          const limit = yield* DispatchModeLimit;
          yield* resolveRuntimeMode(limit?.runtimeMode ?? "approval-required", runtimeMode);
        }
        const { name: called, handle } = yield* mapBotError(
          bots.update({
            botId: bot.id,
            ...(name === undefined ? {} : { name, handle: name }),
            ...(about === undefined ? {} : { about }),
            ...(instructions === undefined ? {} : { instructions }),
            ...(runtimeMode === undefined ? {} : { runtimeMode }),
            ...(face === undefined ? {} : { face }),
          }),
        );
        return { name: called, handle };
      }),
  ),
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
