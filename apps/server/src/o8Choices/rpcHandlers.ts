import { O8_CHOICES_WS_METHODS } from "@oper8/contracts/o8Choices";

import type { ChoiceService } from "./ChoiceService.ts";

export const o8ChoicesRpcHandlers = (service: ChoiceService["Service"]) => ({
  [O8_CHOICES_WS_METHODS.subscribe]: service.subscribe,
  [O8_CHOICES_WS_METHODS.switch]: service.switch,
});
