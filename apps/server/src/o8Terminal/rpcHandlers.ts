import { O8_TERMINAL_WS_METHODS } from "@oper8/contracts/o8Terminal";

import type { ShellFolder } from "./ShellFolder.ts";

export const o8TerminalRpcHandlers = (service: ShellFolder["Service"]) => ({
  [O8_TERMINAL_WS_METHODS.locate]: service.locate,
});
