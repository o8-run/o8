import { O8_BRIEF_WS_METHODS, type O8BriefThreadInput } from "@oper8/contracts/o8Brief";

import type { BriefService } from "./BriefService.ts";

export const o8BriefRpcHandlers = (service: BriefService["Service"]) => ({
  [O8_BRIEF_WS_METHODS.subscribe]: service.subscribe,
  [O8_BRIEF_WS_METHODS.strike]: service.strike,
  [O8_BRIEF_WS_METHODS.request]: service.request,
  [O8_BRIEF_WS_METHODS.carryOn]: ({ threadId }: O8BriefThreadInput) =>
    service.carryOn({ threadId, byOwnAgent: false }),
});
