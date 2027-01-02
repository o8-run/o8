import { O8_REPLY_STYLE_WS_METHODS } from "@oper8/contracts/o8ReplyStyle";

import type { ReplyStyleService } from "./ReplyStyleService.ts";

export const o8ReplyStyleRpcHandlers = (service: ReplyStyleService["Service"]) => ({
  [O8_REPLY_STYLE_WS_METHODS.subscribe]: (_input: object) => service.subscribe,
  [O8_REPLY_STYLE_WS_METHODS.update]: service.update,
});
