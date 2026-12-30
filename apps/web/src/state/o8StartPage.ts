import {
  createO8StartPageAtom,
  createO8StartPageAtoms,
} from "@oper8/client-runtime/state/o8-start-page";

import { connectionAtomRuntime } from "../connection/runtime";
import { o8Bots } from "./o8Bots";
import { o8NeedsAtom } from "./o8NeedsYou";
import { environmentSummaries } from "./presentation";
import { environmentServerConfigsAtom } from "./server";
import { environmentThreadShells } from "./threads";

export const o8StartPage = createO8StartPageAtoms(connectionAtomRuntime);

/** What happened while the owner was away, and what is left. */
export const o8StartPageAtom = createO8StartPageAtom({
  threadShellsAtom: environmentThreadShells.navigationThreadShellsAtom,
  needsAtom: o8NeedsAtom,
  connectedEnvironmentIdsAtom: environmentSummaries.connectedEnvironmentIdsAtom,
  serverConfigsAtom: environmentServerConfigsAtom,
  nextStepsAtom: (environmentId) => o8StartPage.nextSteps({ environmentId, input: {} }),
  botsAtom: (environmentId) => o8Bots.live({ environmentId, input: {} }),
});
