import {
  O8_REVIEW_LOOP_WS_METHODS,
  type O8ReviewLoopFollowInput,
} from "@oper8/contracts/o8ReviewLoop";

import { followReviews } from "./followReviews.ts";
import type { ReviewLoopService } from "./ReviewLoopService.ts";

/** The review loop's WebSocket methods, spread into the server's handler table. */
export const o8ReviewLoopRpcHandlers = (service: ReviewLoopService["Service"]) => ({
  [O8_REVIEW_LOOP_WS_METHODS.subscribe]: (input: O8ReviewLoopFollowInput) =>
    followReviews(service.subscribe, input),
  [O8_REVIEW_LOOP_WS_METHODS.setProject]: service.setProject,
  [O8_REVIEW_LOOP_WS_METHODS.review]: service.review,
  [O8_REVIEW_LOOP_WS_METHODS.approve]: service.approve,
  [O8_REVIEW_LOOP_WS_METHODS.sendBack]: service.sendBack,
  [O8_REVIEW_LOOP_WS_METHODS.putAway]: service.putAway,
  [O8_REVIEW_LOOP_WS_METHODS.leaveQueue]: service.leaveQueue,
  [O8_REVIEW_LOOP_WS_METHODS.answerRule]: service.answerRule,
});
