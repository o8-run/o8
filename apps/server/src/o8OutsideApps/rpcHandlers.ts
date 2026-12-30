import { O8_OUTSIDE_APPS_WS_METHODS } from "@oper8/contracts/o8OutsideApps";

import type { OutsideAppsService } from "./OutsideAppsService.ts";

export const o8OutsideAppsRpcHandlers = (service: OutsideAppsService["Service"]) => ({
  [O8_OUTSIDE_APPS_WS_METHODS.subscribe]: (_input: object) => service.subscribe,
  [O8_OUTSIDE_APPS_WS_METHODS.update]: service.update,
});
