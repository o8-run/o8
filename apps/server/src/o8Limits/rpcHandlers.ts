import { O8_LIMITS_WS_METHODS } from "@oper8/contracts/o8Limits";

import type { LimitsService } from "./LimitsService.ts";

export const o8LimitsRpcHandlers = (service: LimitsService["Service"]) => ({
  [O8_LIMITS_WS_METHODS.subscribe]: (_input: object) => service.subscribe,
  [O8_LIMITS_WS_METHODS.update]: service.update,
  [O8_LIMITS_WS_METHODS.jobCosts]: service.jobCosts,
  [O8_LIMITS_WS_METHODS.weekShares]: (_input: object) => service.weekShares,
});
