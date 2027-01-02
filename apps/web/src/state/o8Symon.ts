import { createO8SymonAtoms } from "@oper8/client-runtime/state/o8-symon";

import { connectionAtomRuntime } from "../connection/runtime";

export const o8Symon = createO8SymonAtoms(connectionAtomRuntime);
