import { O8_CUSTOMER_REPORTS_WS_METHODS } from "@oper8/contracts/o8CustomerReports";

import type { CustomerReportsService } from "./CustomerReportsService.ts";

export const o8CustomerReportsRpcHandlers = (service: CustomerReportsService["Service"]) => ({
  [O8_CUSTOMER_REPORTS_WS_METHODS.subscribe]: (_input: object) => service.subscribe,
  [O8_CUSTOMER_REPORTS_WS_METHODS.setSite]: service.setSite,
  [O8_CUSTOMER_REPORTS_WS_METHODS.move]: service.move,
});
