import { O8_CODE_MAP_WS_METHODS } from "@oper8/contracts/o8CodeMap";

import type { CodeMapService } from "./CodeMapService.ts";

export const o8CodeMapRpcHandlers = (service: CodeMapService["Service"]) => ({
  [O8_CODE_MAP_WS_METHODS.subscribe]: service.subscribe,
  [O8_CODE_MAP_WS_METHODS.chats]: service.chats,
  [O8_CODE_MAP_WS_METHODS.change]: service.change,
});
