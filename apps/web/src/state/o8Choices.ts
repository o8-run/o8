import { createO8ChoicesAtoms } from "@oper8/client-runtime/state/o8-choices";

import { connectionAtomRuntime } from "../connection/runtime";

export const o8Choices = createO8ChoicesAtoms(connectionAtomRuntime);
