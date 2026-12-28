import { createO8CanvasAtoms } from "@oper8/client-runtime/state/o8-canvas";

import { connectionAtomRuntime } from "../connection/runtime";

export const o8Canvas = createO8CanvasAtoms(connectionAtomRuntime);
