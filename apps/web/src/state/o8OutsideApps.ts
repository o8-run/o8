import { createO8OutsideAppsAtoms } from "@oper8/client-runtime/state/o8-outside-apps";

import { connectionAtomRuntime } from "../connection/runtime";

export const o8OutsideApps = createO8OutsideAppsAtoms(connectionAtomRuntime);
