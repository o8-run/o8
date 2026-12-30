import { createO8MoodAtom } from "@oper8/client-runtime/state/o8-mood";

import { environmentThreadShells } from "./threads";

export const o8MoodAtom = createO8MoodAtom(environmentThreadShells.quietThreadShellsAtom);
