import { createO8BotsAtoms } from "@oper8/client-runtime/state/o8-bots";

import { connectionAtomRuntime } from "../connection/runtime";

export const o8Bots = createO8BotsAtoms(connectionAtomRuntime);
