import { O8_NOTES_WS_METHODS } from "@oper8/contracts/o8Notes";

import type { NotesMediaService } from "./NotesMediaService.ts";

export const o8NotesRpcHandlers = (service: NotesMediaService["Service"]) => ({
  [O8_NOTES_WS_METHODS.saveMedia]: service.saveMedia,
});
