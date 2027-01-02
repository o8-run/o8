import { O8_SYMON_WS_METHODS, type O8SymonVoice } from "@oper8/contracts/o8Symon";

import type { SymonConversation } from "../speech/symonConversation.ts";

export const o8SymonRpcHandlers = (symon: SymonConversation["Service"]) => ({
  [O8_SYMON_WS_METHODS.subscribe]: (_input: object) => symon.subscribe,
  [O8_SYMON_WS_METHODS.markRead]: ({ seq }: { readonly seq: number }) => symon.markRead(seq),
  [O8_SYMON_WS_METHODS.setVoice]: ({ voice }: { readonly voice: O8SymonVoice }) =>
    symon.setVoice(voice),
});
