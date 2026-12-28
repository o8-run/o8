import {
  O8_ASK_CLIENT_GUARDED_RPC_SCOPES,
  O8_ASK_RPC_SCOPES,
  O8_ASK_WS_METHODS,
  O8AskRpcs,
} from "./o8Ask.ts";
import {
  O8_BOTS_CLIENT_GUARDED_RPC_SCOPES,
  O8_BOTS_RPC_SCOPES,
  O8_BOTS_WS_METHODS,
  O8BotRpcs,
} from "./o8Bots.ts";
import {
  O8_BRIEF_CLIENT_GUARDED_RPC_SCOPES,
  O8_BRIEF_RPC_SCOPES,
  O8_BRIEF_WS_METHODS,
  O8BriefRpcs,
} from "./o8Brief.ts";
import {
  O8_CANVAS_CLIENT_GUARDED_RPC_SCOPES,
  O8_CANVAS_RPC_SCOPES,
  O8_CANVAS_WS_METHODS,
  O8CanvasRpcs,
} from "./o8Canvas.ts";
import {
  O8_COMPUTER_USE_CLIENT_GUARDED_RPC_SCOPES,
  O8_COMPUTER_USE_RPC_SCOPES,
  O8_COMPUTER_USE_WS_METHODS,
  O8ComputerUseRpcs,
} from "./o8ComputerUse.ts";
import {
  O8_JOB_LINE_CLIENT_GUARDED_RPC_SCOPES,
  O8_JOB_LINE_RPC_SCOPES,
  O8_JOB_LINE_WS_METHODS,
  O8JobLineRpcs,
} from "./o8JobLine.ts";
import { O8_NOTES_CLIENT_GUARDED_RPC_SCOPES, O8_NOTES_RPC_SCOPES, O8NotesRpcs } from "./o8Notes.ts";
import {
  O8_REPLY_STYLE_CLIENT_GUARDED_RPC_SCOPES,
  O8_REPLY_STYLE_RPC_SCOPES,
  O8_REPLY_STYLE_WS_METHODS,
  O8ReplyStyleRpcs,
} from "./o8ReplyStyle.ts";
import {
  O8_REVIEW_LOOP_CLIENT_GUARDED_RPC_SCOPES,
  O8_REVIEW_LOOP_RPC_SCOPES,
  O8_REVIEW_LOOP_WS_METHODS,
  O8ReviewLoopRpcs,
} from "./o8ReviewLoop.ts";
import { O8_SCORECARD_RPC_SCOPES, O8ScorecardRpcs } from "./o8Scorecard.ts";
import {
  O8_SKILL_OFFERS_CLIENT_GUARDED_RPC_SCOPES,
  O8_SKILL_OFFERS_RPC_SCOPES,
  O8_SKILL_OFFERS_WS_METHODS,
  O8SkillOffersRpcs,
} from "./o8SkillOffers.ts";
import {
  O8_SYMON_CLIENT_GUARDED_RPC_SCOPES,
  O8_SYMON_RPC_SCOPES,
  O8_SYMON_WS_METHODS,
  O8SymonRpcs,
} from "./o8Symon.ts";

export * from "./o8Bots.ts";
export * from "./o8Canvas.ts";
export * from "./o8ComputerUse.ts";
export * from "./o8Notes.ts";
export * from "./o8ReplyStyle.ts";
export * from "./o8Scorecard.ts";
export * from "./o8SkillOffers.ts";
export * from "./o8Symon.ts";

/**
 * Every oper8-only RPC and permission scope: the core files spread these once, so a new feature
 * is added here alone. The approach follows Up.computer by Kirill Gurianov
 * (https://github.com/krl-gr/upcomputer, MIT).
 */
export const O8ExtensionRpcs = [
  ...O8ReviewLoopRpcs,
  ...O8AskRpcs,
  ...O8BotRpcs,
  ...O8BriefRpcs,
  ...O8CanvasRpcs,
  ...O8ComputerUseRpcs,
  ...O8JobLineRpcs,
  ...O8NotesRpcs,
  ...O8ReplyStyleRpcs,
  ...O8ScorecardRpcs,
  ...O8SkillOffersRpcs,
  ...O8SymonRpcs,
] as const;

export type O8ExtensionSubscriptionRpcTag =
  | typeof O8_REVIEW_LOOP_WS_METHODS.subscribe
  | typeof O8_ASK_WS_METHODS.subscribe
  | typeof O8_BOTS_WS_METHODS.subscribe
  | typeof O8_BRIEF_WS_METHODS.subscribe
  | typeof O8_CANVAS_WS_METHODS.subscribe
  | typeof O8_COMPUTER_USE_WS_METHODS.subscribe
  | typeof O8_JOB_LINE_WS_METHODS.subscribe
  | typeof O8_REPLY_STYLE_WS_METHODS.subscribe
  | typeof O8_SKILL_OFFERS_WS_METHODS.subscribe
  | typeof O8_SYMON_WS_METHODS.subscribe;

export const O8_EXTENSION_CLIENT_GUARDED_RPC_SCOPES = {
  ...O8_REVIEW_LOOP_CLIENT_GUARDED_RPC_SCOPES,
  ...O8_ASK_CLIENT_GUARDED_RPC_SCOPES,
  ...O8_BOTS_CLIENT_GUARDED_RPC_SCOPES,
  ...O8_BRIEF_CLIENT_GUARDED_RPC_SCOPES,
  ...O8_CANVAS_CLIENT_GUARDED_RPC_SCOPES,
  ...O8_COMPUTER_USE_CLIENT_GUARDED_RPC_SCOPES,
  ...O8_JOB_LINE_CLIENT_GUARDED_RPC_SCOPES,
  ...O8_NOTES_CLIENT_GUARDED_RPC_SCOPES,
  ...O8_REPLY_STYLE_CLIENT_GUARDED_RPC_SCOPES,
  ...O8_SKILL_OFFERS_CLIENT_GUARDED_RPC_SCOPES,
  ...O8_SYMON_CLIENT_GUARDED_RPC_SCOPES,
} as const;

export const O8_EXTENSION_RPC_SCOPES = {
  ...O8_REVIEW_LOOP_RPC_SCOPES,
  ...O8_ASK_RPC_SCOPES,
  ...O8_BOTS_RPC_SCOPES,
  ...O8_BRIEF_RPC_SCOPES,
  ...O8_CANVAS_RPC_SCOPES,
  ...O8_COMPUTER_USE_RPC_SCOPES,
  ...O8_JOB_LINE_RPC_SCOPES,
  ...O8_NOTES_RPC_SCOPES,
  ...O8_REPLY_STYLE_RPC_SCOPES,
  ...O8_SCORECARD_RPC_SCOPES,
  ...O8_SKILL_OFFERS_RPC_SCOPES,
  ...O8_SYMON_RPC_SCOPES,
} as const;
