import {
  O8_JOB_LINE_WS_METHODS,
  type O8JobLineAddInput,
  type O8JobLineChangeInput,
} from "@oper8/contracts/o8JobLine";

import type { JobLineService } from "./JobLineService.ts";

export const o8JobLineRpcHandlers = (service: JobLineService["Service"]) => ({
  [O8_JOB_LINE_WS_METHODS.subscribe]: (_input: object) => service.subscribe,
  [O8_JOB_LINE_WS_METHODS.add]: (input: O8JobLineAddInput) => service.add(input),
  [O8_JOB_LINE_WS_METHODS.change]: (input: O8JobLineChangeInput) => service.change(input),
  [O8_JOB_LINE_WS_METHODS.remove]: service.remove,
  [O8_JOB_LINE_WS_METHODS.steer]: service.steer,
});
