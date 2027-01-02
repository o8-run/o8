import { createO8ComputerUseAtoms } from "@oper8/client-runtime/state/o8-computer-use";

import { connectionAtomRuntime } from "../connection/runtime";

export const o8ComputerUse = createO8ComputerUseAtoms(connectionAtomRuntime);
