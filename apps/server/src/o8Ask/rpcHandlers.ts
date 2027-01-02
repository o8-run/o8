import { O8_ASK_WS_METHODS } from "@oper8/contracts/o8Ask";

import type { AskService } from "./AskService.ts";

export const o8AskRpcHandlers = (service: AskService["Service"]) => ({
  [O8_ASK_WS_METHODS.subscribe]: service.subscribe,
  [O8_ASK_WS_METHODS.undo]: service.undo,
  [O8_ASK_WS_METHODS.setOnlyFinal]: service.setOnlyFinal,
});
