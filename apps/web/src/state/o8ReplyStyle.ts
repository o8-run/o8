import { createO8ReplyStyleAtoms } from "@oper8/client-runtime/state/o8-reply-style";

import { connectionAtomRuntime } from "../connection/runtime";

export const o8ReplyStyle = createO8ReplyStyleAtoms(connectionAtomRuntime);
