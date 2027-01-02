import { O8_COMPUTER_USE_WS_METHODS } from "@oper8/contracts/o8ComputerUse";

import type { ComputerUseService } from "./ComputerUseService.ts";

export const o8ComputerUseRpcHandlers = (service: ComputerUseService["Service"]) => ({
  [O8_COMPUTER_USE_WS_METHODS.subscribe]: (_input: object) => service.subscribe,
  [O8_COMPUTER_USE_WS_METHODS.updateSettings]: service.updateSettings,
  [O8_COMPUTER_USE_WS_METHODS.launchChrome]: (_input: object) => service.launchChrome,
  [O8_COMPUTER_USE_WS_METHODS.stopChrome]: (_input: object) => service.stopChrome,
});
