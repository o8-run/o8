/** Every change is on disk first: a job started without its claim could be started again. */
import { O8JobLineState } from "@oper8/contracts/o8JobLine";

import { makeJsonStore } from "../o8/jsonStore.ts";

export const makeJobLineStore = (stateDir: string) =>
  makeJsonStore({
    stateDir,
    fileName: "o8-job-line.json",
    schema: O8JobLineState,
    empty: { lines: [] },
  });
