import { O8_MAIL_WS_METHODS } from "@oper8/contracts/o8Mail";

import type { MailService } from "./MailService.ts";

export const o8MailRpcHandlers = (service: MailService["Service"]) => ({
  [O8_MAIL_WS_METHODS.subscribe]: (_input: object) => service.subscribe,
  [O8_MAIL_WS_METHODS.setAccount]: service.setAccount,
  [O8_MAIL_WS_METHODS.addAccount]: service.addAccount,
  [O8_MAIL_WS_METHODS.answer]: service.answer,
  [O8_MAIL_WS_METHODS.draft]: service.draft,
  [O8_MAIL_WS_METHODS.saveDraft]: service.saveDraft,
});
