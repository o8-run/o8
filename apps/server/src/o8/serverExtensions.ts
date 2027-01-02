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
import * as ChoiceService from "../o8Choices/ChoiceService.ts";
import { o8ChoicesRpcHandlers } from "../o8Choices/rpcHandlers.ts";
import * as CodeMapService from "../o8CodeMap/CodeMapService.ts";
import { o8CodeMapRpcHandlers } from "../o8CodeMap/rpcHandlers.ts";
import * as ComputerUseService from "../o8ComputerUse/ComputerUseService.ts";
import { o8ComputerUseRpcHandlers } from "../o8ComputerUse/rpcHandlers.ts";
import * as CustomerReportsService from "../o8CustomerReports/CustomerReportsService.ts";
import { o8CustomerReportsRpcHandlers } from "../o8CustomerReports/rpcHandlers.ts";
import * as JobLineService from "../o8JobLine/JobLineService.ts";
import { o8JobLineRpcHandlers } from "../o8JobLine/rpcHandlers.ts";
import * as LimitsService from "../o8Limits/LimitsService.ts";
import { o8LimitsRpcHandlers } from "../o8Limits/rpcHandlers.ts";
import * as MailService from "../o8Mail/MailService.ts";
import { o8MailRpcHandlers } from "../o8Mail/rpcHandlers.ts";
import * as NotesMediaService from "../o8Notes/NotesMediaService.ts";
import { o8NotesRpcHandlers } from "../o8Notes/rpcHandlers.ts";
import { o8PromptsRpcHandlers } from "../o8Prompts/listPrompts.ts";
import { o8RunStoryRpcHandlers } from "../o8RunStory/readRunStory.ts";
import * as OutsideAppsService from "../o8OutsideApps/OutsideAppsService.ts";
import { o8OutsideAppsRpcHandlers } from "../o8OutsideApps/rpcHandlers.ts";
import * as ReplyStyleService from "../o8ReplyStyle/ReplyStyleService.ts";
import { o8ReplyStyleRpcHandlers } from "../o8ReplyStyle/rpcHandlers.ts";
import { o8ScorecardRpcHandlers } from "../o8Scorecard/readScorecard.ts";
import { o8SetAsideRpcHandlers } from "../o8SetAside/rpcHandlers.ts";
import * as SetAsideService from "../o8SetAside/SetAsideService.ts";
import { o8SkillOffersRpcHandlers } from "../o8SkillOffers/rpcHandlers.ts";
import * as SkillOfferService from "../o8SkillOffers/SkillOfferService.ts";
import { o8StartPageRpcHandlers } from "../o8StartPage/rpcHandlers.ts";
import { o8SymonRpcHandlers } from "../o8Symon/rpcHandlers.ts";
import { o8TerminalRpcHandlers } from "../o8Terminal/rpcHandlers.ts";
import * as ShellFolder from "../o8Terminal/ShellFolder.ts";
import { o8UndoSendRpcHandlers } from "../o8UndoSend/rpcHandlers.ts";
import * as UndoSendService from "../o8UndoSend/UndoSendService.ts";
import * as SymonConversation from "../speech/symonConversation.ts";

export { O8_FEATURE_MIGRATIONS, runRegisteredO8Migrations } from "./featureMigrations.ts";

/** Single merged service layer for oper8 server extensions, wired once in `server.ts`. */
export const O8ExtensionServicesLayer = Layer.mergeAll(
  BotService.layer,
  BriefService.layer,
  CanvasService.layer,
  ChoiceService.layer,
  CodeMapService.layer,
  ComputerUseService.layer,
  LimitsService.layer,
  MailService.layer,
  NotesMediaService.layer,
  OutsideAppsService.layer,
  ReplyStyleService.layer,
  ShellFolder.layer,
  SkillOfferService.layer,
  SymonConversation.layer,
);

/** Single RPC handler spread for oper8 server extensions, wired once in `ws.ts`. */
export const getO8ExtensionRpcHandlers = Effect.gen(function* () {
  const o8Ask = yield* AskService.AskService;
  const o8Bots = yield* BotService.BotService;
  const o8Brief = yield* BriefService.BriefService;
  const o8Canvas = yield* CanvasService.CanvasService;
  const o8Choices = yield* ChoiceService.ChoiceService;
  const o8CodeMap = yield* CodeMapService.CodeMapService;
  const o8ComputerUse = yield* ComputerUseService.ComputerUseService;
  const o8CustomerReports = yield* CustomerReportsService.CustomerReportsService;
  const o8JobLine = yield* JobLineService.JobLineService;
  const o8Limits = yield* LimitsService.LimitsService;
  const o8Mail = yield* MailService.MailService;
  const o8Notes = yield* NotesMediaService.NotesMediaService;
  const o8OutsideApps = yield* OutsideAppsService.OutsideAppsService;
  const o8Prompts = yield* o8PromptsRpcHandlers;
  const o8RunStory = yield* o8RunStoryRpcHandlers;
  const o8ReplyStyle = yield* ReplyStyleService.ReplyStyleService;
  const o8SetAside = yield* SetAsideService.SetAsideService;
  const o8SkillOffers = yield* SkillOfferService.SkillOfferService;
  const o8Scorecard = yield* o8ScorecardRpcHandlers;
  const o8StartPage = yield* o8StartPageRpcHandlers(o8Brief);
  const o8UndoSend = yield* UndoSendService.UndoSendService;
  const shellFolder = yield* ShellFolder.ShellFolder;
  const symon = yield* SymonConversation.SymonConversation;
  return {
    ...o8AskRpcHandlers(o8Ask),
    ...o8BotsRpcHandlers(o8Bots),
    ...o8BriefRpcHandlers(o8Brief),
    ...o8CanvasRpcHandlers(o8Canvas),
    ...o8ChoicesRpcHandlers(o8Choices),
    ...o8CodeMapRpcHandlers(o8CodeMap),
    ...o8ComputerUseRpcHandlers(o8ComputerUse),
    ...o8CustomerReportsRpcHandlers(o8CustomerReports),
    ...o8JobLineRpcHandlers(o8JobLine),
    ...o8LimitsRpcHandlers(o8Limits),
    ...o8MailRpcHandlers(o8Mail),
    ...o8NotesRpcHandlers(o8Notes),
    ...o8OutsideAppsRpcHandlers(o8OutsideApps),
    ...o8Prompts,
    ...o8RunStory,
    ...o8ReplyStyleRpcHandlers(o8ReplyStyle),
    ...o8Scorecard,
    ...o8SetAsideRpcHandlers(o8SetAside),
    ...o8SkillOffersRpcHandlers(o8SkillOffers),
    ...o8StartPage,
    ...o8SymonRpcHandlers(symon),
    ...o8TerminalRpcHandlers(shellFolder),
    ...o8UndoSendRpcHandlers(o8UndoSend),
  };
});
