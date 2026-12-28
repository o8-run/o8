import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as AskService from "../o8Ask/AskService.ts";
import { o8AskRpcHandlers } from "../o8Ask/rpcHandlers.ts";
import * as BotService from "../o8Bots/BotService.ts";
import { o8BotsRpcHandlers } from "../o8Bots/rpcHandlers.ts";
import * as BriefService from "../o8Brief/BriefService.ts";
import { o8BriefRpcHandlers } from "../o8Brief/rpcHandlers.ts";
import * as CanvasService from "../o8Canvas/CanvasService.ts";
import { o8CanvasRpcHandlers } from "../o8Canvas/rpcHandlers.ts";
import * as ComputerUseService from "../o8ComputerUse/ComputerUseService.ts";
import { o8ComputerUseRpcHandlers } from "../o8ComputerUse/rpcHandlers.ts";
import * as JobLineService from "../o8JobLine/JobLineService.ts";
import { o8JobLineRpcHandlers } from "../o8JobLine/rpcHandlers.ts";
import * as NotesMediaService from "../o8Notes/NotesMediaService.ts";
import { o8NotesRpcHandlers } from "../o8Notes/rpcHandlers.ts";
import * as ReplyStyleService from "../o8ReplyStyle/ReplyStyleService.ts";
import { o8ReplyStyleRpcHandlers } from "../o8ReplyStyle/rpcHandlers.ts";
import { o8ScorecardRpcHandlers } from "../o8Scorecard/readScorecard.ts";
import { o8SkillOffersRpcHandlers } from "../o8SkillOffers/rpcHandlers.ts";
import * as SkillOfferService from "../o8SkillOffers/SkillOfferService.ts";
import { o8SymonRpcHandlers } from "../o8Symon/rpcHandlers.ts";
import * as SymonConversation from "../speech/symonConversation.ts";

export { O8_FEATURE_MIGRATIONS, runRegisteredO8Migrations } from "./featureMigrations.ts";

/** Single merged service layer for oper8 server extensions, wired once in `server.ts`. */
export const O8ExtensionServicesLayer = Layer.mergeAll(
  BotService.layer,
  BriefService.layer,
  CanvasService.layer,
  ComputerUseService.layer,
  NotesMediaService.layer,
  ReplyStyleService.layer,
  SkillOfferService.layer,
  SymonConversation.layer,
);

/** Single RPC handler spread for oper8 server extensions, wired once in `ws.ts`. */
export const getO8ExtensionRpcHandlers = Effect.gen(function* () {
  const o8Ask = yield* AskService.AskService;
  const o8Bots = yield* BotService.BotService;
  const o8Brief = yield* BriefService.BriefService;
  const o8Canvas = yield* CanvasService.CanvasService;
  const o8ComputerUse = yield* ComputerUseService.ComputerUseService;
  const o8JobLine = yield* JobLineService.JobLineService;
  const o8Notes = yield* NotesMediaService.NotesMediaService;
  const o8ReplyStyle = yield* ReplyStyleService.ReplyStyleService;
  const o8SkillOffers = yield* SkillOfferService.SkillOfferService;
  const o8Scorecard = yield* o8ScorecardRpcHandlers;
  const symon = yield* SymonConversation.SymonConversation;
  return {
    ...o8AskRpcHandlers(o8Ask),
    ...o8BotsRpcHandlers(o8Bots),
    ...o8BriefRpcHandlers(o8Brief),
    ...o8CanvasRpcHandlers(o8Canvas),
    ...o8ComputerUseRpcHandlers(o8ComputerUse),
    ...o8JobLineRpcHandlers(o8JobLine),
    ...o8NotesRpcHandlers(o8Notes),
    ...o8ReplyStyleRpcHandlers(o8ReplyStyle),
    ...o8Scorecard,
    ...o8SkillOffersRpcHandlers(o8SkillOffers),
    ...o8SymonRpcHandlers(symon),
  };
});
