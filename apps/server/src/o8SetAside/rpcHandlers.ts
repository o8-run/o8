import { O8_SET_ASIDE_WS_METHODS } from "@oper8/contracts/o8SetAside";

import type { SetAsideService } from "./SetAsideService.ts";

export const o8SetAsideRpcHandlers = (service: SetAsideService["Service"]) => ({
  [O8_SET_ASIDE_WS_METHODS.subscribe]: service.subscribe,
  [O8_SET_ASIDE_WS_METHODS.setOn]: service.setOn,
  [O8_SET_ASIDE_WS_METHODS.stillHere]: service.stillHere,
});
