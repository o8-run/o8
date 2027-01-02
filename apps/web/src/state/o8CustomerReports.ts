import { createO8CustomerReportsAtoms } from "@oper8/client-runtime/state/o8-customer-reports";

import { connectionAtomRuntime } from "../connection/runtime";

export const o8CustomerReports = createO8CustomerReportsAtoms(connectionAtomRuntime);
