import { createO8BotPageAtoms } from "@oper8/client-runtime/state/o8-bot-page";

import { o8Bots } from "./o8Bots";
import { o8NeedsAtom } from "./o8NeedsYou";
import { serverEnvironment } from "./server";
import { environmentThreadShells } from "./threads";

/** A bot's page, by its computer and then by the bot. */
export const o8BotPageAtom = createO8BotPageAtoms({
  botsAtom: (environmentId) => o8Bots.live({ environmentId, input: {} }),
  tasksAtom: (environmentId) => serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
  needsAtom: o8NeedsAtom,
  threadShellAtom: environmentThreadShells.quietThreadShellAtom,
});
