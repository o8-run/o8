import {
  O8_BOTS_WS_METHODS,
  type O8BotMemoryDeleteInput,
  type O8BotMemoryUpsertInput,
} from "@oper8/contracts/o8Bots";

import type { BotService } from "./BotService.ts";

/** Local bots WebSocket RPC handlers spread into the server's handler table via o8Extensions. */
export const o8BotsRpcHandlers = (service: BotService["Service"]) => ({
  [O8_BOTS_WS_METHODS.subscribe]: (_input: object) => service.subscribe,
  [O8_BOTS_WS_METHODS.create]: service.create,
  [O8_BOTS_WS_METHODS.update]: service.update,
  [O8_BOTS_WS_METHODS.delete]: service.remove,
  [O8_BOTS_WS_METHODS.upsertMemory]: (input: O8BotMemoryUpsertInput) =>
    service.upsertMemory({ ...input, owner: input.owner ?? "user" }),
  [O8_BOTS_WS_METHODS.deleteMemory]: (input: O8BotMemoryDeleteInput) =>
    service.deleteMemory({ ...input, actor: "user" }),
  [O8_BOTS_WS_METHODS.mention]: service.mention,
  [O8_BOTS_WS_METHODS.ask]: service.ask,
});
