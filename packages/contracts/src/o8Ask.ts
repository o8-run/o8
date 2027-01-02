/**
 * oper8's Ask: one card per action that others can see or that can't be taken back. The card is an
 * ordinary question that waits for a message, so every client shows it and it outlives a restart.
 * This record holds the facts and what came of it, also of what went ahead without a card.
 */
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";

import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSettingsWriteScope,
  EnvironmentAuthorizationError,
} from "./auth.ts";
import {
  IsoDateTime,
  ProjectId,
  RuntimeRequestId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";

/** How far an action goes: this computer, other people's eyes, access to something, or money. */
export const O8AskReach = Schema.Literals(["here", "outside", "access", "spend"]);
export type O8AskReach = typeof O8AskReach.Type;

const line = (max: number) => TrimmedNonEmptyString.check(Schema.isMaxLength(max));

/** What someone else wrote and the action answers or passes on. Their words: shown as plain text. */
export const O8AskReplyTo = Schema.Struct({
  who: line(120),
  text: line(8000),
  link: Schema.optionalKey(line(1000).check(Schema.isPattern(/^https?:\/\/\S+$/i))),
});
export type O8AskReplyTo = typeof O8AskReplyTo.Type;

export const O8AskAction = Schema.Struct({
  title: line(80),
  does: line(400),
  reach: O8AskReach,
  seenBy: line(200),
  undo: Schema.Struct({ possible: Schema.Boolean, how: line(300) }),
  /** What the agent did not check, so a yes is given knowing it. */
  notChecked: Schema.NullOr(line(300)),
  /** Only while the card waits: a client gets it for no other ask. */
  replyTo: Schema.optionalKey(O8AskReplyTo),
});
export type O8AskAction = typeof O8AskAction.Type;

/**
 * `replied` is an answer in the person's own words, which the agent has to read. `undoing` lasts
 * from the person's Undo until the agent says it is undone. `closed` got no answer.
 */
export const O8AskStatus = Schema.Literals([
  "waiting",
  "allowed",
  "refused",
  "replied",
  "done",
  "failed",
  "undoing",
  "undone",
  "closed",
]);
export type O8AskStatus = typeof O8AskStatus.Type;

export const O8Ask = Schema.Struct({
  id: TrimmedNonEmptyString,
  projectId: ProjectId,
  threadId: ThreadId,
  /** The question that carries this ask to the clients. */
  requestId: RuntimeRequestId,
  action: O8AskAction,
  status: O8AskStatus,
  askedAt: IsoDateTime,
  answeredAt: Schema.NullOr(IsoDateTime),
  /** `chat` is the agent's word that the person said yes in the chat. */
  answeredIn: Schema.NullOr(Schema.Literals(["card", "chat"])),
  /**
   * It went ahead without a card, because it can be undone. A field of its own, since a client from
   * before it can't read a list with a new answer in it.
   */
  withoutCard: Schema.optionalKey(Schema.Boolean),
  /** The person's own words, when they typed an answer. */
  reply: Schema.NullOr(Schema.String),
  /** What the agent says came of it. */
  result: Schema.NullOr(Schema.String),
  endedAt: Schema.NullOr(IsoDateTime),
});
export type O8Ask = typeof O8Ask.Type;

export const O8AskState = Schema.Struct({
  /** Oldest first. */
  asks: Schema.Array(O8Ask),
  /** Only what can't be undone gets a card. Absent from a server that always asks. */
  onlyFinal: Schema.optionalKey(Schema.Boolean),
});
export type O8AskState = typeof O8AskState.Type;

export class O8AskError extends Schema.TaggedError<O8AskError>()("O8AskError", {
  message: Schema.String,
}) {}

export const O8_ASK_WS_METHODS = {
  subscribe: "o8Ask.subscribe",
  undo: "o8Ask.undo",
  setOnlyFinal: "o8Ask.setOnlyFinal",
} as const;

/** How long what went ahead without a card counts as recent. */
export const O8_ASK_RECENT_MS = 24 * 60 * 60 * 1000;

export const O8AskSubscribeInput = Schema.Struct({
  /** Only what went ahead without a card and is recent, for a client that shows no more. */
  recent: Schema.optionalKey(Schema.Boolean),
});
export type O8AskSubscribeInput = typeof O8AskSubscribeInput.Type;

export const O8AskUndoInput = Schema.Struct({ askId: TrimmedNonEmptyString });
export type O8AskUndoInput = typeof O8AskUndoInput.Type;

export const O8AskSetOnlyFinalInput = Schema.Struct({ onlyFinal: Schema.Boolean });
export type O8AskSetOnlyFinalInput = typeof O8AskSetOnlyFinalInput.Type;

const RpcError = Schema.Union([O8AskError, EnvironmentAuthorizationError]);

export const O8AskRpcs = [
  Rpc.make(O8_ASK_WS_METHODS.subscribe, {
    payload: O8AskSubscribeInput,
    success: O8AskState,
    error: RpcError,
    stream: true,
  }),
  Rpc.make(O8_ASK_WS_METHODS.undo, {
    payload: O8AskUndoInput,
    success: O8Ask,
    error: RpcError,
  }),
  Rpc.make(O8_ASK_WS_METHODS.setOnlyFinal, {
    payload: O8AskSetOnlyFinalInput,
    success: O8AskSetOnlyFinalInput,
    error: RpcError,
  }),
] as const;

/** Clients check these before offering the action; the server checks every request. */
export const O8_ASK_CLIENT_GUARDED_RPC_SCOPES = {
  [O8_ASK_WS_METHODS.undo]: AuthOrchestrationOperateScope,
  [O8_ASK_WS_METHODS.setOnlyFinal]: AuthSettingsWriteScope,
} as const;

export const O8_ASK_RPC_SCOPES = {
  ...O8_ASK_CLIENT_GUARDED_RPC_SCOPES,
  [O8_ASK_WS_METHODS.subscribe]: AuthOrchestrationReadScope,
} as const;
