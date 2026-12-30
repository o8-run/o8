import { O8_UNDO_SEND_WS_METHODS } from "@oper8/contracts/o8UndoSend";

import type { UndoSendService } from "./UndoSendService.ts";

export const o8UndoSendRpcHandlers = (service: UndoSendService["Service"]) => ({
  [O8_UNDO_SEND_WS_METHODS.undo]: service.undo,
});
