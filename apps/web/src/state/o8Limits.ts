import { createO8LimitsAtoms } from "@oper8/client-runtime/state/o8-limits";

import { connectionAtomRuntime } from "../connection/runtime";

export const o8Limits = createO8LimitsAtoms(connectionAtomRuntime);
