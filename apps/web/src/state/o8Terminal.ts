import { createO8TerminalAtoms } from "@oper8/client-runtime/state/o8-terminal";

import { connectionAtomRuntime } from "../connection/runtime";

export const o8TerminalEnvironment = createO8TerminalAtoms(connectionAtomRuntime);
