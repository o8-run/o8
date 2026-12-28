import { O8_SKILL_OFFERS_WS_METHODS } from "@oper8/contracts/o8SkillOffers";

import type { SkillOfferService } from "./SkillOfferService.ts";

export const o8SkillOffersRpcHandlers = (service: SkillOfferService["Service"]) => ({
  [O8_SKILL_OFFERS_WS_METHODS.subscribe]: (_input: object) => service.subscribe,
  [O8_SKILL_OFFERS_WS_METHODS.save]: service.save,
  [O8_SKILL_OFFERS_WS_METHODS.dismiss]: service.dismiss,
  [O8_SKILL_OFFERS_WS_METHODS.setEnabled]: service.setEnabled,
});
