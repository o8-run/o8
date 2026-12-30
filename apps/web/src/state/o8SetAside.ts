import { createO8SetAsideAtoms } from "@oper8/client-runtime/state/o8-set-aside";

import { connectionAtomRuntime } from "../connection/runtime";

export const o8SetAside = createO8SetAsideAtoms(connectionAtomRuntime);
