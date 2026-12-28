import { createO8ScorecardAtoms } from "@oper8/client-runtime/state/o8-scorecard";

import { connectionAtomRuntime } from "../connection/runtime";

export const o8Scorecard = createO8ScorecardAtoms(connectionAtomRuntime);
