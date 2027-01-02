import { O8_CANVAS_WS_METHODS } from "@oper8/contracts/o8Canvas";

import type { CanvasService } from "./CanvasService.ts";

export const o8CanvasRpcHandlers = (canvas: CanvasService["Service"]) => ({
  [O8_CANVAS_WS_METHODS.subscribe]: canvas.subscribe,
  [O8_CANVAS_WS_METHODS.focus]: canvas.focus,
  [O8_CANVAS_WS_METHODS.respond]: canvas.respond,
});
