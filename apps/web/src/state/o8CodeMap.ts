import { createO8CodeMapAtoms } from "@oper8/client-runtime/state/o8-code-map";

import { connectionAtomRuntime } from "../connection/runtime";

export const o8CodeMap = createO8CodeMapAtoms(connectionAtomRuntime);
