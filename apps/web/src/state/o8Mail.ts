import { createO8MailAtoms } from "@oper8/client-runtime/state/o8-mail";

import { connectionAtomRuntime } from "../connection/runtime";

export const o8Mail = createO8MailAtoms(connectionAtomRuntime);
