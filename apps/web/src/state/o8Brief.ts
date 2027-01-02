import { createO8BriefAtoms } from "@oper8/client-runtime/state/o8-brief";

import { connectionAtomRuntime } from "../connection/runtime";

export const o8Brief = createO8BriefAtoms(connectionAtomRuntime);
