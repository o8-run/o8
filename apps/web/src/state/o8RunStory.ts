import { createO8RunStoryAtoms } from "@oper8/client-runtime/state/o8-run-story";

import { connectionAtomRuntime } from "../connection/runtime";

export const o8RunStory = createO8RunStoryAtoms(connectionAtomRuntime);
