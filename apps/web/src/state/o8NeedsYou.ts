import { createO8NeedsAtom } from "@oper8/client-runtime/state/o8-needs-you";

import { o8JobLine } from "./o8JobLine";
import { o8ReviewLoop } from "./o8ReviewLoop";
import { environmentSummaries } from "./presentation";
import { environmentThreadDetails, environmentThreadShells } from "./threads";

/** What waits for the owner on every connected computer, the most urgent first. */
export const o8NeedsAtom = createO8NeedsAtom({
  threadShellsAtom: environmentThreadShells.quietThreadShellsAtom,
  childThreadInputsAtom: environmentThreadShells.childThreadInputsAtom,
  pendingRequestsAtom: environmentThreadDetails.pendingRequestsAtom,
  connectedEnvironmentIdsAtom: environmentSummaries.connectedEnvironmentIdsAtom,
  linesAtom: (environmentId) => o8JobLine.live({ environmentId, input: {} }),
  openReviewsAtom: (environmentId) => o8ReviewLoop.live({ environmentId, input: { open: true } }),
});
