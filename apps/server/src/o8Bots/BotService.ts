import { CommandId, MessageId, ProjectId, ThreadId } from "@oper8/contracts/baseSchemas";
import { ModelSelection } from "@oper8/contracts/modelSelection";
import {
  extractRememberCommand,
  normalizeBotHandle,
  O8_BOT_MAX_MEMORIES,
  O8BotError,
  O8BotId,
  selectBotMemoriesForContext,
  type O8Bot,
  type O8BotAvatar,
  type O8BotCreateInput,
  type O8BotDeleteInput,
  type O8BotMemory,
  type O8BotMemoryDeleteInput,
  type O8BotMemoryMode,
  type O8BotMemoryOwner,
  type O8BotMemoryUpsertInput,
  type O8BotMentionInput,
  type O8BotMentionResult,
  type O8BotRun,
  type O8BotRunStatus,
  type O8BotState,
  type O8BotUpdateInput,
} from "@oper8/contracts/o8Bots";
import { DEFAULT_RUNTIME_MODE, type RuntimeMode } from "@oper8/contracts/providerPolicy";
import { randomUuidV4 } from "@oper8/provider-core/server/randomUuid";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import { runtimeModeRank } from "../mcp/delegatedTaskModes.ts";
import {
  ProviderRegistry,
  registerO8TurnContextResolver,
  ThreadLaunchService,
  ThreadManagementService,
} from "../o8/extensionApi.ts";

const decodeModelSelection = Schema.decodeUnknownOption(Schema.fromJsonString(ModelSelection));
const encodeModelSelection = Schema.encodeSync(Schema.fromJsonString(ModelSelection));
const isO8BotError = Schema.is(O8BotError);

interface BotRow {
  readonly id: string;
  readonly name: string;
  readonly handle: string;
  readonly instructions: string;
  readonly project_id: string;
  readonly thread_id: string;
  readonly model_selection_json: string | null;
  readonly runtime_mode: string;
  readonly memory_mode: string;
  readonly avatar_color: string;
  readonly avatar_glyph: string;
  readonly archived_at: string | null;
  readonly created_at: string;
  readonly updated_at: string;
}

interface MemoryRow {
  readonly bot_id: string;
  readonly id: string;
  readonly owner: string;
  readonly text: string;
  readonly created_at: string;
  readonly updated_at: string;
}

interface RunRow {
  readonly id: string;
  readonly bot_id: string;
  readonly run_thread_id: string;
  readonly title: string;
  readonly status: string;
  readonly summary: string | null;
  readonly created_at: string;
  readonly updated_at: string;
}

const DEFAULT_AVATAR_COLORS = [
  "#2a3ff0",
  "#0f766e",
  "#b45309",
  "#be185d",
  "#4338ca",
  "#3f6212",
] as const;

const refuse = (message: string) => new O8BotError({ message });

const nowIso = Effect.map(DateTime.now, DateTime.formatIso);

function parseBotRow(row: BotRow): O8Bot {
  const decodedModel =
    row.model_selection_json !== null ? decodeModelSelection(row.model_selection_json) : null;
  const runtimeMode: RuntimeMode =
    row.runtime_mode === "full-access" ||
    row.runtime_mode === "auto-accept-edits" ||
    row.runtime_mode === "approval-required"
      ? row.runtime_mode
      : DEFAULT_RUNTIME_MODE;
  const memoryMode: O8BotMemoryMode =
    row.memory_mode === "managed_by_agent" ? "managed_by_agent" : "managed_by_o8";
  return {
    id: O8BotId.make(row.id),
    name: row.name,
    handle: row.handle,
    instructions: row.instructions,
    projectId: ProjectId.make(row.project_id),
    threadId: ThreadId.make(row.thread_id),
    modelSelection: decodedModel && decodedModel._tag === "Some" ? decodedModel.value : null,
    runtimeMode,
    memoryMode,
    avatar: {
      color: row.avatar_color,
      glyph: row.avatar_glyph,
    },
    archivedAt: row.archived_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function parseMemoryRow(row: MemoryRow): O8BotMemory {
  const owner: O8BotMemoryOwner = row.owner === "user" ? "user" : "bot";
  return {
    id: row.id,
    botId: O8BotId.make(row.bot_id),
    owner,
    text: row.text,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function parseRunRow(row: RunRow): O8BotRun {
  const status: O8BotRunStatus =
    row.status === "completed" ||
    row.status === "blocked" ||
    row.status === "needs_you" ||
    row.status === "failed"
      ? row.status
      : "running";
  return {
    id: row.id,
    botId: O8BotId.make(row.bot_id),
    runThreadId: ThreadId.make(row.run_thread_id),
    title: row.title,
    status,
    summary: row.summary,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function classifyRunOutput(text: string): {
  readonly status: "completed" | "blocked" | "needs_you";
  readonly summary: string;
} {
  const trimmed = text.trim();
  if (/^blocked:/i.test(trimmed)) {
    return { status: "blocked", summary: trimmed };
  }
  if (/^needs[\s_-]+you:/i.test(trimmed)) {
    return { status: "needs_you", summary: trimmed };
  }
  return { status: "completed", summary: trimmed };
}

export function formatBotTurnContext(bot: O8Bot, memories: ReadonlyArray<O8BotMemory>): string {
  const sections: Array<string> = [
    `<o8_bot name="${bot.name}" handle="@${bot.handle}" memory_mode="${bot.memoryMode}">`,
    bot.instructions.trim() !== ""
      ? `Persona & instructions:\n${bot.instructions.trim()}`
      : `You are ${bot.name}, a persistent local assistant in oper8.`,
  ];

  if (bot.memoryMode === "managed_by_o8") {
    const { included, omittedCount } = selectBotMemoriesForContext(memories);
    if (included.length > 0) {
      const lines = included.map((m) => `- [${m.id}] (${m.owner}) ${m.text}`);
      sections.push(`Saved memories:\n${lines.join("\n")}`);
      if (omittedCount > 0) {
        sections.push(
          `(${omittedCount} additional memories omitted for budget; call o8_bot_memory to inspect them.)`,
        );
      }
    }
    sections.push(
      "Tools: use o8_bot_remember / o8_bot_forget / o8_bot_memory for durable facts (user-owned facts cannot be changed by you), o8_bot_history_search to search older messages in this permanent conversation, and o8_bot_assign to offload longer background work into a separate run whose result returns here.",
    );
  } else {
    sections.push(
      "Memory for this bot is managed by the agent itself; do not rely on o8_bot_remember.",
    );
  }

  sections.push("</o8_bot>");
  return sections.join("\n\n");
}

export class BotService extends Context.Service<
  BotService,
  {
    readonly getState: Effect.Effect<O8BotState, O8BotError>;
    readonly subscribe: Stream.Stream<O8BotState, O8BotError>;
    readonly getBotByThreadId: (threadId: ThreadId) => Effect.Effect<O8Bot | null, O8BotError>;
    readonly create: (input: O8BotCreateInput) => Effect.Effect<O8Bot, O8BotError>;
    readonly update: (input: O8BotUpdateInput) => Effect.Effect<O8Bot, O8BotError>;
    readonly remove: (
      input: O8BotDeleteInput,
    ) => Effect.Effect<{ readonly deleted: boolean }, O8BotError>;
    readonly listMemories: (
      botId: O8BotId,
      offset?: number,
      limit?: number,
    ) => Effect.Effect<
      {
        readonly memories: ReadonlyArray<O8BotMemory & { readonly inContext: boolean }>;
        readonly nextOffset: number | null;
      },
      O8BotError
    >;
    readonly upsertMemory: (
      input: O8BotMemoryUpsertInput & { readonly owner: O8BotMemoryOwner },
    ) => Effect.Effect<O8BotMemory, O8BotError>;
    readonly deleteMemory: (
      input: O8BotMemoryDeleteInput & { readonly actor: O8BotMemoryOwner },
    ) => Effect.Effect<{ readonly deleted: boolean }, O8BotError>;
    readonly searchHistory: (input: {
      readonly botId: O8BotId;
      readonly query: string;
    }) => Effect.Effect<
      ReadonlyArray<{ readonly messageId: string; readonly excerpt: string }>,
      O8BotError
    >;
    readonly mention: (input: O8BotMentionInput) => Effect.Effect<O8BotMentionResult, O8BotError>;
    /**
     * Asks a bot something during a voice call: the request joins its permanent chat, and the
     * reply comes back once its run finishes, or `finished: false` when it takes longer.
     */
    readonly askOnCall: (input: {
      readonly handle: string;
      readonly text: string;
      readonly timeoutMs: number;
    }) => Effect.Effect<
      {
        readonly name: string;
        readonly handle: string;
        readonly reply: string;
        readonly finished: boolean;
      },
      O8BotError
    >;
    readonly assignBackgroundRun: (input: {
      readonly botId: O8BotId;
      /** The run does no more than this or the bot's own setting, whichever is less. */
      readonly callerRuntimeMode: RuntimeMode;
      readonly title: string;
      readonly description: string;
      readonly fallbackOnFailure?: boolean;
    }) => Effect.Effect<O8BotRun, O8BotError>;
  }
>()("oper8/o8Bots/BotService") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const launches = yield* ThreadLaunchService.ThreadLaunchService;
  const providers = yield* ProviderRegistry.ProviderRegistry;
  const hub = yield* PubSub.sliding<O8BotState>(32);
  const fibers = yield* FiberMap.make<string>();

  const sqlFail = (cause: unknown) =>
    isO8BotError(cause)
      ? cause
      : refuse(`Bot storage failed: ${cause instanceof Error ? cause.message : String(cause)}`);

  const readState = Effect.fn("O8Bots.readState")(function* () {
    const botRows = yield* sql<BotRow>`
        SELECT * FROM o8_bots ORDER BY archived_at IS NOT NULL ASC, created_at ASC
      `;
    const memoryRows = yield* sql<MemoryRow>`
        SELECT * FROM o8_bot_memories ORDER BY updated_at DESC
      `;
    const runRows = yield* sql<RunRow>`
        SELECT * FROM o8_bot_runs ORDER BY created_at DESC LIMIT 100
      `;
    return {
      bots: botRows.map(parseBotRow),
      memories: memoryRows.map(parseMemoryRow),
      runs: runRows.map(parseRunRow),
    } satisfies O8BotState;
  }, Effect.mapError(sqlFail));

  const publish = Effect.fn("O8Bots.publish")(function* () {
    const state = yield* readState();
    yield* PubSub.publish(hub, state);
    return state;
  });

  const getBotById = Effect.fn("O8Bots.getBotById")(function* (botId: O8BotId) {
    const rows = yield* sql<BotRow>`
        SELECT * FROM o8_bots WHERE id = ${botId} LIMIT 1
      `;
    const row = rows[0];
    return row ? parseBotRow(row) : null;
  }, Effect.mapError(sqlFail));

  const getBotByThreadId = Effect.fn("O8Bots.getBotByThreadId")(function* (threadId: ThreadId) {
    const rows = yield* sql<BotRow>`
        SELECT * FROM o8_bots WHERE thread_id = ${threadId} LIMIT 1
      `;
    const row = rows[0];
    return row ? parseBotRow(row) : null;
  }, Effect.mapError(sqlFail));

  const readBotMemories = Effect.fn("O8Bots.readBotMemories")(function* (botId: O8BotId) {
    const rows = yield* sql<MemoryRow>`
        SELECT * FROM o8_bot_memories WHERE bot_id = ${botId} ORDER BY updated_at DESC
      `;
    return rows.map(parseMemoryRow);
  }, Effect.mapError(sqlFail));

  const upsertMemoryInternal = Effect.fn("O8Bots.upsertMemory")(function* (
    input: O8BotMemoryUpsertInput & { readonly owner: O8BotMemoryOwner },
  ) {
    const bot = yield* getBotById(input.botId);
    if (bot === null) return yield* refuse("Bot not found.");
    const existingMemories = yield* readBotMemories(input.botId);
    const id = input.id?.trim() || `mem-${(yield* randomUuidV4).slice(0, 8)}`;
    const existing = existingMemories.find((m) => m.id === id);

    if (existing !== undefined && existing.owner === "user" && input.owner === "bot") {
      return yield* refuse(
        `Memory "${id}" was written by the user and cannot be modified by the bot.`,
      );
    }

    const timestamp = yield* nowIso;
    if (existing === undefined && existingMemories.length >= O8_BOT_MAX_MEMORIES) {
      const oldestBotMemory = [...existingMemories]
        .filter((m) => m.owner === "bot")
        .toSorted((a, b) => a.updatedAt.localeCompare(b.updatedAt))[0];
      if (oldestBotMemory === undefined) {
        return yield* refuse(
          `This bot already has ${O8_BOT_MAX_MEMORIES} user-owned memories. Delete one before adding another.`,
        );
      }
      yield* sql`
          DELETE FROM o8_bot_memories WHERE bot_id = ${input.botId} AND id = ${oldestBotMemory.id}
        `;
    }

    yield* sql`
        INSERT INTO o8_bot_memories (bot_id, id, owner, text, created_at, updated_at)
        VALUES (${input.botId}, ${id}, ${input.owner}, ${input.text}, ${existing?.createdAt ?? timestamp}, ${timestamp})
        ON CONFLICT(bot_id, id) DO UPDATE SET
          owner = excluded.owner,
          text = excluded.text,
          updated_at = excluded.updated_at
      `;

    yield* publish();
    return {
      id,
      botId: input.botId,
      owner: input.owner,
      text: input.text,
      createdAt: existing?.createdAt ?? timestamp,
      updatedAt: timestamp,
    } satisfies O8BotMemory;
  }, Effect.mapError(sqlFail));

  const unregisterTurnContext = registerO8TurnContextResolver("o8.bots", (input) =>
    Effect.gen(function* () {
      const bot = yield* getBotByThreadId(input.threadId);
      if (bot === null || bot.archivedAt !== null) return undefined;
      if (bot.memoryMode === "managed_by_o8") {
        const rememberFact = extractRememberCommand(input.userText);
        if (rememberFact !== null) {
          yield* upsertMemoryInternal({
            botId: bot.id,
            text: rememberFact,
            owner: "user",
          }).pipe(Effect.ignore);
        }
      }
      const memories = bot.memoryMode === "managed_by_o8" ? yield* readBotMemories(bot.id) : [];
      return formatBotTurnContext(bot, memories);
    }).pipe(Effect.orElseSucceed(() => undefined)),
  );
  yield* Effect.addFinalizer(() => Effect.sync(unregisterTurnContext));

  const pickDefaultModelSelection = Effect.fn("O8Bots.pickDefaultModel")(function* () {
    const list = yield* providers.getProviders;
    const ready = list.find((provider) => provider.enabled && provider.models.length > 0);
    const fallback = ready ?? list.find((provider) => provider.models.length > 0);
    if (fallback === undefined) {
      return yield* refuse("No provider with models is available to start a bot thread.");
    }
    const model = fallback.models[0];
    if (model === undefined) {
      return yield* refuse("No model is configured on the selected provider.");
    }
    return {
      instanceId: fallback.instanceId,
      model: model.slug,
    } satisfies ModelSelection;
  });

  const latestAssistantReply = Effect.fn("O8Bots.latestAssistantReply")(function* (
    threadId: ThreadId,
  ) {
    const projection = yield* threads
      .getThreadProjection(threadId)
      .pipe(Effect.mapError((cause) => refuse(`Could not read thread: ${cause.message}`)));
    const items = [...projection.turnItems].toReversed();
    for (const item of items) {
      if (item.type === "assistant_message" && item.text.trim() !== "") {
        return item.text.trim();
      }
    }
    return "";
  });

  const create = Effect.fn("O8Bots.create")(function* (input: O8BotCreateInput) {
    const id = O8BotId.make(`bot-${(yield* randomUuidV4).slice(0, 12)}`);
    const handle = normalizeBotHandle(input.handle ?? input.name);
    const timestamp = yield* nowIso;
    const runtimeMode = input.runtimeMode ?? DEFAULT_RUNTIME_MODE;
    const memoryMode = input.memoryMode ?? "managed_by_o8";
    const avatar: O8BotAvatar = input.avatar ?? {
      color:
        DEFAULT_AVATAR_COLORS[Math.abs(handle.charCodeAt(0) ?? 0) % DEFAULT_AVATAR_COLORS.length]!,
      glyph: input.name.trim().slice(0, 2).toUpperCase() || "B",
    };

    let threadId: ThreadId;
    let modelSelection: ModelSelection | null = input.modelSelection ?? null;

    if (input.existingThreadId !== undefined) {
      const shell = yield* threads
        .getThreadShell(input.existingThreadId)
        .pipe(Effect.mapError((cause) => refuse(`Could not inspect thread: ${cause.message}`)));
      if (shell === null || shell.deletedAt != null || shell.archivedAt != null) {
        return yield* refuse("That thread cannot be converted into a bot.");
      }
      threadId = input.existingThreadId;
      modelSelection = modelSelection ?? shell.modelSelection;
    } else {
      const resolvedModel = modelSelection ?? (yield* pickDefaultModelSelection());
      modelSelection = resolvedModel;
      threadId = ThreadId.make(`bot-thread-${(yield* randomUuidV4).slice(0, 12)}`);
      yield* launches
        .launch({
          commandId: CommandId.make(`o8-bot-create-${id}`),
          threadId,
          projectId: input.projectId,
          title: input.name,
          titleRenamed: true,
          modelSelection: resolvedModel,
          runtimeMode,
          interactionMode: "default",
          workspaceStrategy: { type: "root" },
          createdBy: "user",
          creationSource: "web",
        })
        .pipe(
          Effect.mapError((cause) =>
            refuse(
              `Could not create bot thread: ${cause instanceof Error ? cause.message : String(cause)}`,
            ),
          ),
        );
    }

    const encodedModel = modelSelection !== null ? encodeModelSelection(modelSelection) : null;
    yield* sql`
      INSERT INTO o8_bots (
        id, name, handle, instructions, project_id, thread_id,
        model_selection_json, runtime_mode, memory_mode,
        avatar_color, avatar_glyph, archived_at, created_at, updated_at
      ) VALUES (
        ${id}, ${input.name}, ${handle}, ${input.instructions ?? ""},
        ${input.projectId}, ${threadId}, ${encodedModel}, ${runtimeMode},
        ${memoryMode}, ${avatar.color}, ${avatar.glyph}, ${null},
        ${timestamp}, ${timestamp}
      )
    `.pipe(Effect.mapError(sqlFail));

    yield* publish();
    const created = yield* getBotById(id);
    if (created === null) return yield* refuse("Bot was created but could not be reloaded.");
    return created;
  });

  const update = Effect.fn("O8Bots.update")(function* (input: O8BotUpdateInput) {
    const existing = yield* getBotById(input.botId);
    if (existing === null) return yield* refuse("Bot not found.");
    const timestamp = yield* nowIso;
    const name = input.name ?? existing.name;
    const handle = input.handle !== undefined ? normalizeBotHandle(input.handle) : existing.handle;
    const instructions = input.instructions ?? existing.instructions;
    const modelSelection =
      input.modelSelection !== undefined ? input.modelSelection : existing.modelSelection;
    const runtimeMode = input.runtimeMode ?? existing.runtimeMode;
    const memoryMode = input.memoryMode ?? existing.memoryMode;
    const avatar = input.avatar ?? existing.avatar;
    const archivedAt =
      input.archived === undefined ? existing.archivedAt : input.archived ? timestamp : null;

    yield* sql`
      UPDATE o8_bots SET
        name = ${name},
        handle = ${handle},
        instructions = ${instructions},
        model_selection_json = ${modelSelection !== null ? encodeModelSelection(modelSelection) : null},
        runtime_mode = ${runtimeMode},
        memory_mode = ${memoryMode},
        avatar_color = ${avatar.color},
        avatar_glyph = ${avatar.glyph},
        archived_at = ${archivedAt},
        updated_at = ${timestamp}
      WHERE id = ${input.botId}
    `.pipe(Effect.mapError(sqlFail));

    yield* publish();
    const next = yield* getBotById(input.botId);
    if (next === null) return yield* refuse("Bot disappeared after update.");
    return next;
  });

  const remove = Effect.fn("O8Bots.remove")(function* (input: O8BotDeleteInput) {
    yield* sql`DELETE FROM o8_bot_memories WHERE bot_id = ${input.botId}`;
    yield* sql`DELETE FROM o8_bot_runs WHERE bot_id = ${input.botId}`;
    yield* sql`DELETE FROM o8_bots WHERE id = ${input.botId}`;
    yield* publish();
    return { deleted: true } as const;
  }, Effect.mapError(sqlFail));

  const listMemories = Effect.fn("O8Bots.listMemories")(function* (
    botId: O8BotId,
    offset = 0,
    limit = 50,
  ) {
    const all = yield* readBotMemories(botId);
    const { included } = selectBotMemoriesForContext(all);
    const includedIds = new Set(included.map((m) => m.id));
    const ordered = [...all].toSorted((left, right) => {
      if (left.owner !== right.owner) return left.owner === "user" ? -1 : 1;
      return right.updatedAt.localeCompare(left.updatedAt);
    });
    const slice = ordered.slice(offset, offset + limit).map((memory) => ({
      ...memory,
      inContext: includedIds.has(memory.id),
    }));
    const nextOffset = offset + slice.length < ordered.length ? offset + slice.length : null;
    return { memories: slice, nextOffset };
  });

  const deleteMemory = Effect.fn("O8Bots.deleteMemory")(function* (
    input: O8BotMemoryDeleteInput & { readonly actor: O8BotMemoryOwner },
  ) {
    const all = yield* readBotMemories(input.botId);
    const target = all.find((m) => m.id === input.id);
    if (target === undefined) return { deleted: false } as const;
    if (target.owner === "user" && input.actor === "bot") {
      return yield* refuse(
        `Memory "${input.id}" was written by the user and cannot be deleted by the bot.`,
      );
    }
    yield* sql`
      DELETE FROM o8_bot_memories WHERE bot_id = ${input.botId} AND id = ${input.id}
    `.pipe(Effect.mapError(sqlFail));
    yield* publish();
    return { deleted: true } as const;
  });

  const searchHistory = Effect.fn("O8Bots.searchHistory")(function* (input: {
    readonly botId: O8BotId;
    readonly query: string;
  }) {
    const bot = yield* getBotById(input.botId);
    if (bot === null) return yield* refuse("Bot not found.");
    const projection = yield* threads
      .getThreadProjection(bot.threadId)
      .pipe(Effect.mapError((cause) => refuse(`History search failed: ${cause.message}`)));
    const needle = input.query.trim().toLowerCase();
    const results: Array<{ readonly messageId: string; readonly excerpt: string }> = [];
    for (const item of [...projection.turnItems].toReversed()) {
      if (item.type !== "user_message" && item.type !== "assistant_message") continue;
      const lower = item.text.toLowerCase();
      const idx = lower.indexOf(needle);
      if (idx === -1) continue;
      const start = Math.max(0, idx - 120);
      const end = Math.min(item.text.length, idx + needle.length + 180);
      results.push({
        messageId: String(item.id),
        excerpt: item.text.slice(start, end).trim(),
      });
      if (results.length >= 12) break;
    }
    return results;
  });

  const mention = Effect.fn("O8Bots.mention")(function* (input: O8BotMentionInput) {
    const bot = yield* getBotById(input.botId);
    if (bot === null || bot.archivedAt !== null) {
      return yield* refuse("Bot not found or archived.");
    }
    const originProjection = yield* threads
      .getThreadProjection(input.originThreadId)
      .pipe(Effect.mapError((cause) => refuse(`Could not read origin thread: ${cause.message}`)));

    const recentMessages = originProjection.turnItems
      .filter((item) => item.type === "user_message" || item.type === "assistant_message")
      .slice(-6)
      .map((item) => {
        const speaker = item.type === "user_message" ? "User" : "Assistant";
        const body = item.text.trim().slice(0, 800);
        return `${speaker}: ${body}`;
      })
      .join("\n\n");

    const prompt = [
      `<cross_chat_mention origin_thread="${input.originThreadId}" origin_title="${originProjection.thread.title}">`,
      recentMessages !== "" ? `Recent context from that thread:\n${recentMessages}` : "",
      `User's request for @${bot.handle}:\n${input.text}`,
      "</cross_chat_mention>",
    ]
      .filter(Boolean)
      .join("\n\n");

    const key = `o8-bot-mention-${yield* randomUuidV4}`;
    yield* threads
      .sendToThread({
        projectId: bot.projectId,
        commandId: CommandId.make(key),
        threadId: bot.threadId,
        messageId: MessageId.make(key),
        text: prompt,
        attachments: [],
        ...(bot.modelSelection !== null ? { modelSelection: bot.modelSelection } : {}),
        mode: "queue",
        createdBy: "user",
        creationSource: "web",
      })
      .pipe(
        Effect.mapError((cause) =>
          refuse(
            `Could not send mention to bot: ${cause instanceof Error ? cause.message : String(cause)}`,
          ),
        ),
      );

    return {
      botId: bot.id,
      botThreadId: bot.threadId,
      originThreadId: input.originThreadId,
    } satisfies O8BotMentionResult;
  });

  const askOnCall = Effect.fn("O8Bots.askOnCall")(function* (input: {
    readonly handle: string;
    readonly text: string;
    readonly timeoutMs: number;
  }) {
    const wanted = input.handle.replace(/^@/, "").trim().toLowerCase();
    const { bots } = yield* readState();
    const bot = bots.find(
      (candidate) => candidate.archivedAt === null && candidate.handle.toLowerCase() === wanted,
    );
    if (bot === undefined) return yield* refuse(`No bot named @${wanted}.`);
    const key = `o8-bot-call-${yield* randomUuidV4}`;
    const sent = yield* threads
      .sendToThread({
        projectId: bot.projectId,
        commandId: CommandId.make(key),
        threadId: bot.threadId,
        messageId: MessageId.make(key),
        text: [
          "<voice_call>",
          "The user is on a voice call with you and other bots, hosted by Symon. Your reply is spoken aloud as you.",
          "Answer in one to three short spoken sentences: no markdown, links, code or lists. Use your tools first if you need to.",
          `Request: ${input.text}`,
          "</voice_call>",
        ].join("\n"),
        attachments: [],
        ...(bot.modelSelection !== null ? { modelSelection: bot.modelSelection } : {}),
        mode: "queue",
        createdBy: "user",
        creationSource: "web",
      })
      .pipe(
        Effect.mapError((cause) =>
          refuse(
            `Could not reach @${bot.handle}: ${cause instanceof Error ? cause.message : String(cause)}`,
          ),
        ),
      );
    const waited = yield* threads
      .waitForThread({
        projectId: bot.projectId,
        threadId: bot.threadId,
        runId: sent.run.id,
        timeoutMs: input.timeoutMs,
      })
      .pipe(
        Effect.mapError((cause) => refuse(`Could not wait for @${bot.handle}: ${cause.message}`)),
      );
    const finished = waited.run?.status === "completed";
    const reply = finished
      ? yield* latestAssistantReply(bot.threadId).pipe(Effect.orElseSucceed(() => ""))
      : "";
    return { name: bot.name, handle: bot.handle, reply, finished };
  });

  const assignBackgroundRun = Effect.fn("O8Bots.assignBackgroundRun")(function* (input: {
    readonly botId: O8BotId;
    readonly callerRuntimeMode: RuntimeMode;
    readonly title: string;
    readonly description: string;
    readonly fallbackOnFailure?: boolean;
  }) {
    const bot = yield* getBotById(input.botId);
    if (bot === null) return yield* refuse("Bot not found.");
    const runRecordId = `botrun-${(yield* randomUuidV4).slice(0, 12)}`;
    const runThreadId = ThreadId.make(`o8-bot-run-${(yield* randomUuidV4).slice(0, 12)}`);
    const timestamp = yield* nowIso;
    const modelSelection = bot.modelSelection ?? (yield* pickDefaultModelSelection());
    const messageId = MessageId.make(`o8-bot-assign-msg-${runRecordId}`);

    const taskPrompt = [
      `Background task assigned by bot "${bot.name}" (@${bot.handle}).`,
      `Title: ${input.title}`,
      "",
      input.description,
      "",
      "If you cannot continue without a user decision, start your final reply with `NEEDS YOU:` followed by the question.",
      "If you are blocked by an external failure or missing prerequisite, start your final reply with `BLOCKED:` followed by why.",
    ].join("\n");

    const launched = yield* launches
      .launch({
        commandId: CommandId.make(`o8-bot-assign-${runRecordId}`),
        threadId: runThreadId,
        projectId: bot.projectId,
        title: `[${bot.name}] ${input.title}`.slice(0, 120),
        titleRenamed: true,
        modelSelection,
        // The bot's chat may have been turned down since the bot was set up.
        runtimeMode:
          runtimeModeRank(input.callerRuntimeMode) < runtimeModeRank(bot.runtimeMode)
            ? input.callerRuntimeMode
            : bot.runtimeMode,
        interactionMode: "default",
        workspaceStrategy: { type: "root" },
        initialMessage: {
          messageId,
          text: taskPrompt,
          attachments: [],
        },
        createdBy: "system",
        creationSource: "server",
      })
      .pipe(
        Effect.mapError((cause) =>
          refuse(
            `Could not launch background run: ${cause instanceof Error ? cause.message : String(cause)}`,
          ),
        ),
      );

    const run = launched.projection.runs.find((candidate) => candidate.userMessageId === messageId);
    yield* sql`
      INSERT INTO o8_bot_runs (id, bot_id, run_thread_id, title, status, summary, created_at, updated_at)
      VALUES (${runRecordId}, ${bot.id}, ${runThreadId}, ${input.title}, 'running', ${null}, ${timestamp}, ${timestamp})
    `.pipe(Effect.mapError(sqlFail));
    yield* publish();

    const watchRun = Effect.gen(function* () {
      const waited = yield* threads.waitForThread({
        projectId: bot.projectId,
        threadId: runThreadId,
        ...(run !== undefined ? { runId: run.id } : {}),
        timeoutMs: 30 * 60_000,
      });

      const finishedStatus = waited.run?.status;
      let finalStatus: O8BotRunStatus = "completed";
      let summary = yield* latestAssistantReply(runThreadId).pipe(Effect.orElseSucceed(() => ""));

      if (finishedStatus === "failed" || finishedStatus === "interrupted") {
        if (input.fallbackOnFailure === true) {
          const retryKey = `o8-bot-retry-${runRecordId}`;
          const retried = yield* threads
            .sendToThread({
              projectId: bot.projectId,
              commandId: CommandId.make(retryKey),
              threadId: runThreadId,
              messageId: MessageId.make(retryKey),
              text: "The previous attempt failed or was interrupted. Inspect what happened, finish the task cleanly, or reply starting with `BLOCKED:` if you cannot proceed.",
              attachments: [],
              mode: "queue",
              createdBy: "system",
              creationSource: "server",
            })
            .pipe(Effect.option);
          if (retried._tag === "Some") {
            const retryWait = yield* threads.waitForThread({
              projectId: bot.projectId,
              threadId: runThreadId,
              runId: retried.value.run.id,
              timeoutMs: 15 * 60_000,
            });
            summary = yield* latestAssistantReply(runThreadId).pipe(Effect.orElseSucceed(() => ""));
            finalStatus =
              retryWait.run?.status === "completed" ? classifyRunOutput(summary).status : "failed";
          } else {
            finalStatus = "failed";
          }
        } else {
          finalStatus = "failed";
        }
      } else {
        const classified = classifyRunOutput(summary);
        finalStatus = classified.status;
        summary = classified.summary;
      }

      const updatedAt = yield* nowIso;
      yield* sql`
        UPDATE o8_bot_runs SET status = ${finalStatus}, summary = ${summary}, updated_at = ${updatedAt}
        WHERE id = ${runRecordId}
      `.pipe(Effect.ignore);
      yield* publish().pipe(Effect.ignore);

      const header =
        finalStatus === "needs_you"
          ? `Background run "${input.title}" NEEDS YOU`
          : finalStatus === "blocked"
            ? `Background run "${input.title}" is BLOCKED`
            : finalStatus === "failed"
              ? `Background run "${input.title}" FAILED`
              : `Background run "${input.title}" completed`;

      const wakeKey = `o8-bot-wake-${runRecordId}`;
      yield* threads
        .sendToThread({
          projectId: bot.projectId,
          commandId: CommandId.make(wakeKey),
          threadId: bot.threadId,
          messageId: MessageId.make(wakeKey),
          text: `${header} (run thread: ${runThreadId}).\n\n${summary || "(No output recorded.)"}`,
          attachments: [],
          mode: "queue",
          createdBy: "system",
          creationSource: "server",
        })
        .pipe(Effect.ignore);
    }).pipe(Effect.ignoreCause);

    yield* FiberMap.run(fibers, runRecordId, watchRun);

    return {
      id: runRecordId,
      botId: bot.id,
      runThreadId,
      title: input.title,
      status: "running",
      summary: null,
      createdAt: timestamp,
      updatedAt: timestamp,
    } satisfies O8BotRun;
  });

  const subscribe = Stream.unwrap(
    Effect.gen(function* () {
      const initial = yield* readState();
      const changes = Stream.fromPubSub(hub);
      return Stream.concat(Stream.make(initial), changes);
    }),
  );

  return BotService.of({
    getState: readState(),
    subscribe,
    getBotByThreadId,
    create,
    update,
    remove,
    listMemories,
    upsertMemory: upsertMemoryInternal,
    deleteMemory,
    searchHistory,
    mention,
    askOnCall,
    assignBackgroundRun,
  });
});

export const layer = Layer.effect(BotService, make);
