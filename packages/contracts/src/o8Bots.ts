import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSettingsWriteScope,
  EnvironmentAuthorizationError,
} from "./auth.ts";
import { IsoDateTime, ProjectId, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { ModelSelection } from "./modelSelection.ts";
import { RuntimeMode } from "./providerPolicy.ts";

export const O8_BOT_MAX_MEMORIES = 200;
export const O8_BOT_MEMORY_CONTEXT_BUDGET = 12_000;

export const O8BotId = TrimmedNonEmptyString.pipe(Schema.brand("O8BotId"));
export type O8BotId = typeof O8BotId.Type;

export const O8BotMemoryMode = Schema.Literals(["managed_by_o8", "managed_by_agent"]);
export type O8BotMemoryMode = typeof O8BotMemoryMode.Type;

export const O8BotMemoryOwner = Schema.Literals(["user", "bot"]);
export type O8BotMemoryOwner = typeof O8BotMemoryOwner.Type;

export const O8BotRunStatus = Schema.Literals([
  "running",
  "completed",
  "blocked",
  "needs_you",
  "failed",
]);
export type O8BotRunStatus = typeof O8BotRunStatus.Type;

/** The shapes a bot's face can have. */
export const O8BotFace = Schema.Literals([
  "lens",
  "bubble",
  "mail",
  "shield",
  "cube",
  "tag",
  "moon",
  "sun",
  "heart",
  "book",
  "star",
  "cloud",
]);
export type O8BotFace = typeof O8BotFace.Type;
export const O8_BOT_FACES = O8BotFace.literals;

export const O8BotAvatar = Schema.Struct({
  color: TrimmedNonEmptyString,
  glyph: TrimmedNonEmptyString,
  /**
   * An `O8BotFace`, or null for the one that goes with its job. Any string, so a face added
   * later doesn't break an older client's list. An older server sends none and can't keep one.
   */
  face: Schema.optional(Schema.NullOr(Schema.String)),
});
export type O8BotAvatar = typeof O8BotAvatar.Type;

export const O8Bot = Schema.Struct({
  id: O8BotId,
  name: TrimmedNonEmptyString,
  handle: TrimmedNonEmptyString,
  instructions: Schema.String,
  projectId: ProjectId,
  threadId: ThreadId,
  modelSelection: Schema.NullOr(ModelSelection),
  runtimeMode: RuntimeMode,
  memoryMode: O8BotMemoryMode,
  avatar: O8BotAvatar,
  /** What it is for, in one line. */
  about: Schema.optional(Schema.String),
  archivedAt: Schema.NullOr(IsoDateTime),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type O8Bot = typeof O8Bot.Type;

export const O8BotMemory = Schema.Struct({
  id: TrimmedNonEmptyString,
  botId: O8BotId,
  owner: O8BotMemoryOwner,
  text: TrimmedNonEmptyString,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type O8BotMemory = typeof O8BotMemory.Type;

/**
 * What set a run off: the person from its page, its schedule, the bot itself, another chat that
 * named it, or a voice call. Any string, so one added later doesn't break a client's whole list.
 */
export const O8BotRunStart = Schema.Union([
  Schema.Literals(["person", "schedule", "bot", "chat", "call"]),
  Schema.String,
]);
export type O8BotRunStart = typeof O8BotRunStart.Type;

export const O8BotRun = Schema.Struct({
  id: TrimmedNonEmptyString,
  botId: O8BotId,
  runThreadId: ThreadId,
  title: TrimmedNonEmptyString,
  status: O8BotRunStatus,
  summary: Schema.NullOr(Schema.String),
  /** Its status says failed, and a person did that. Older clients know no status of its own. */
  stopped: Schema.optional(Schema.Boolean),
  startedBy: Schema.optional(O8BotRunStart),
  /** The chat that named the bot, when one did. */
  startedFrom: Schema.optional(ThreadId),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type O8BotRun = typeof O8BotRun.Type;

/** What a bot's newest report said in full, and its newest answer. The summary in `runs` is cut. */
export const O8BotReport = Schema.Struct({
  botId: O8BotId,
  runId: TrimmedNonEmptyString,
  text: Schema.String,
});
export type O8BotReport = typeof O8BotReport.Type;

export const O8BotState = Schema.Struct({
  bots: Schema.Array(O8Bot),
  memories: Schema.Array(O8BotMemory),
  runs: Schema.Array(O8BotRun),
  reports: Schema.optional(Schema.Array(O8BotReport)),
});
export type O8BotState = typeof O8BotState.Type;

export class O8BotError extends Schema.TaggedError<O8BotError>()("O8BotError", {
  message: Schema.String,
}) {}

/** Null goes back to the face that goes with its job. */
const O8BotFacePick = Schema.NullOr(O8BotFace);

const O8BotAbout = Schema.String.check(Schema.isMaxLength(200));

export const O8BotCreateInput = Schema.Struct({
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(80)),
  handle: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(48))),
  about: Schema.optional(O8BotAbout),
  instructions: Schema.optional(Schema.String.check(Schema.isMaxLength(20_000))),
  projectId: ProjectId,
  /** A chat that becomes the bot. It keeps its own project, model and permissions. */
  existingThreadId: Schema.optional(ThreadId),
  modelSelection: Schema.optional(Schema.NullOr(ModelSelection)),
  runtimeMode: Schema.optional(RuntimeMode),
  memoryMode: Schema.optional(O8BotMemoryMode),
  avatar: Schema.optional(O8BotAvatar),
  face: Schema.optional(O8BotFacePick),
});
export type O8BotCreateInput = typeof O8BotCreateInput.Type;

export const O8BotUpdateInput = Schema.Struct({
  botId: O8BotId,
  name: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(80))),
  handle: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(48))),
  about: Schema.optional(O8BotAbout),
  instructions: Schema.optional(Schema.String.check(Schema.isMaxLength(20_000))),
  modelSelection: Schema.optional(Schema.NullOr(ModelSelection)),
  runtimeMode: Schema.optional(RuntimeMode),
  memoryMode: Schema.optional(O8BotMemoryMode),
  avatar: Schema.optional(O8BotAvatar),
  face: Schema.optional(O8BotFacePick),
  archived: Schema.optional(Schema.Boolean),
});
export type O8BotUpdateInput = typeof O8BotUpdateInput.Type;

export const O8BotDeleteInput = Schema.Struct({
  botId: O8BotId,
});
export type O8BotDeleteInput = typeof O8BotDeleteInput.Type;

export const O8BotMemoryUpsertInput = Schema.Struct({
  botId: O8BotId,
  id: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(120))),
  /** Who said it. The person's own by default; the bot's when they take back forgetting it. */
  owner: Schema.optional(O8BotMemoryOwner),
  text: TrimmedNonEmptyString.check(Schema.isMaxLength(2_000)),
});
export type O8BotMemoryUpsertInput = typeof O8BotMemoryUpsertInput.Type;

export const O8BotMemoryDeleteInput = Schema.Struct({
  botId: O8BotId,
  id: TrimmedNonEmptyString,
});
export type O8BotMemoryDeleteInput = typeof O8BotMemoryDeleteInput.Type;

export const O8BotMentionInput = Schema.Struct({
  botId: O8BotId,
  originThreadId: ThreadId,
  text: TrimmedNonEmptyString.check(Schema.isMaxLength(16_000)),
});
export type O8BotMentionInput = typeof O8BotMentionInput.Type;

export const O8BotMentionResult = Schema.Struct({
  botId: O8BotId,
  botThreadId: ThreadId,
  originThreadId: ThreadId,
});
export type O8BotMentionResult = typeof O8BotMentionResult.Type;

/** Something for the bot to do, from its page. */
export const O8BotAskInput = Schema.Struct({
  botId: O8BotId,
  text: TrimmedNonEmptyString.check(Schema.isMaxLength(16_000)),
});
export type O8BotAskInput = typeof O8BotAskInput.Type;

export const O8_BOTS_WS_METHODS = {
  subscribe: "o8Bots.subscribe",
  create: "o8Bots.create",
  update: "o8Bots.update",
  delete: "o8Bots.delete",
  upsertMemory: "o8Bots.upsertMemory",
  deleteMemory: "o8Bots.deleteMemory",
  mention: "o8Bots.mention",
  ask: "o8Bots.ask",
} as const;

const BotRpcError = Schema.Union([O8BotError, EnvironmentAuthorizationError]);

export const O8BotRpcs = [
  Rpc.make(O8_BOTS_WS_METHODS.subscribe, {
    payload: Schema.Struct({}),
    success: O8BotState,
    error: BotRpcError,
    stream: true,
  }),
  Rpc.make(O8_BOTS_WS_METHODS.create, {
    payload: O8BotCreateInput,
    success: O8Bot,
    error: BotRpcError,
  }),
  Rpc.make(O8_BOTS_WS_METHODS.update, {
    payload: O8BotUpdateInput,
    success: O8Bot,
    error: BotRpcError,
  }),
  Rpc.make(O8_BOTS_WS_METHODS.delete, {
    payload: O8BotDeleteInput,
    success: Schema.Struct({ deleted: Schema.Boolean }),
    error: BotRpcError,
  }),
  Rpc.make(O8_BOTS_WS_METHODS.upsertMemory, {
    payload: O8BotMemoryUpsertInput,
    success: O8BotMemory,
    error: BotRpcError,
  }),
  Rpc.make(O8_BOTS_WS_METHODS.deleteMemory, {
    payload: O8BotMemoryDeleteInput,
    success: Schema.Struct({ deleted: Schema.Boolean }),
    error: BotRpcError,
  }),
  Rpc.make(O8_BOTS_WS_METHODS.mention, {
    payload: O8BotMentionInput,
    success: O8BotMentionResult,
    error: BotRpcError,
  }),
  Rpc.make(O8_BOTS_WS_METHODS.ask, {
    payload: O8BotAskInput,
    success: O8BotRun,
    error: BotRpcError,
  }),
] as const;

export const O8_BOTS_CLIENT_GUARDED_RPC_SCOPES = {
  [O8_BOTS_WS_METHODS.create]: AuthOrchestrationOperateScope,
  [O8_BOTS_WS_METHODS.update]: AuthSettingsWriteScope,
  [O8_BOTS_WS_METHODS.delete]: AuthSettingsWriteScope,
  [O8_BOTS_WS_METHODS.upsertMemory]: AuthSettingsWriteScope,
  [O8_BOTS_WS_METHODS.deleteMemory]: AuthSettingsWriteScope,
  [O8_BOTS_WS_METHODS.mention]: AuthOrchestrationOperateScope,
  [O8_BOTS_WS_METHODS.ask]: AuthOrchestrationOperateScope,
} as const;

export const O8_BOTS_RPC_SCOPES = {
  ...O8_BOTS_CLIENT_GUARDED_RPC_SCOPES,
  [O8_BOTS_WS_METHODS.subscribe]: AuthOrchestrationReadScope,
} as const;

export function normalizeBotHandle(value: string): string {
  const cleaned = value
    .trim()
    .toLowerCase()
    .replace(/^@+/, "")
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned.length > 0 ? cleaned.slice(0, 48) : "bot";
}

/**
 * Packs a bot's memories within the per-turn character budget: user-authored facts come first
 * (newest first), followed by bot-authored facts (newest first).
 */
export function selectBotMemoriesForContext(
  memories: ReadonlyArray<O8BotMemory>,
  budgetChars: number = O8_BOT_MEMORY_CONTEXT_BUDGET,
): {
  readonly included: ReadonlyArray<O8BotMemory>;
  readonly omittedCount: number;
} {
  const sorted = [...memories].sort((left, right) => {
    if (left.owner !== right.owner) return left.owner === "user" ? -1 : 1;
    return right.updatedAt.localeCompare(left.updatedAt);
  });
  const included: Array<O8BotMemory> = [];
  let used = 0;
  for (const memory of sorted) {
    const cost = memory.id.length + memory.text.length + 24;
    if (used + cost > budgetChars && included.length > 0) continue;
    if (used + cost > budgetChars) break;
    included.push(memory);
    used += cost;
  }
  return {
    included,
    omittedCount: Math.max(0, sorted.length - included.length),
  };
}

/** Parses `Remember: <fact>` from a user message (colon required, case-insensitive). */
export function extractRememberCommand(text: string): string | null {
  const match = /^\s*remember:\s*(.+)$/is.exec(text);
  const fact = match?.[1]?.trim();
  return fact && fact.length > 0 ? fact.slice(0, 2_000) : null;
}
