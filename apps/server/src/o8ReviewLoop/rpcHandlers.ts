import { O8_REVIEW_LOOP_WS_METHODS } from "@oper8/contracts/o8ReviewLoop";

import type { ReviewLoopService } from "./ReviewLoopService.ts";

/** The review loop's WebSocket methods, spread into the server's handler table. */
export const o8ReviewLoopRpcHandlers = (service: ReviewLoopService["Service"]) => ({
  [O8_REVIEW_LOOP_WS_METHODS.subscribe]: (_input: object) => service.subscribe,
  [O8_REVIEW_LOOP_WS_METHODS.setProject]: service.setProject,
  [O8_REVIEW_LOOP_WS_METHODS.review]: service.review,
  [O8_REVIEW_LOOP_WS_METHODS.approve]: service.approve,
  [O8_REVIEW_LOOP_WS_METHODS.sendBack]: service.sendBack,
  [O8_REVIEW_LOOP_WS_METHODS.answerRule]: service.answerRule,
});
