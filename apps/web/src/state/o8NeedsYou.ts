import {
  createO8NeedsAtom,
  createO8NeedsKnownAtom,
} from "@oper8/client-runtime/state/o8-needs-you";

import { o8CustomerReports } from "./o8CustomerReports";
import { o8JobLine } from "./o8JobLine";
import { o8Mail } from "./o8Mail";
import { o8ReviewLoop } from "./o8ReviewLoop";
import { environmentSummaries } from "./presentation";
import { allEnvironmentShellsBootstrappedAtom } from "./shell";
import { environmentThreadDetails, environmentThreadShells } from "./threads";

const input: Parameters<typeof createO8NeedsAtom>[0] = {
  threadShellsAtom: environmentThreadShells.quietThreadShellsAtom,
  childThreadInputsAtom: environmentThreadShells.childThreadInputsAtom,
  pendingRequestsAtom: environmentThreadDetails.pendingRequestsAtom,
  connectedEnvironmentIdsAtom: environmentSummaries.connectedEnvironmentIdsAtom,
  linesAtom: (environmentId) => o8JobLine.live({ environmentId, input: {} }),
  openReviewsAtom: (environmentId) => o8ReviewLoop.live({ environmentId, input: { open: true } }),
  reportsAtom: (environmentId) => o8CustomerReports.live({ environmentId, input: {} }),
  mailAtom: (environmentId) => o8Mail.live({ environmentId, input: {} }),
};

/** What waits for the owner on every connected computer, the most urgent first. */
export const o8NeedsAtom = createO8NeedsAtom(input);

/** Until every connected computer has answered, an empty list does not mean nothing waits. */
export const o8NeedsKnownAtom = createO8NeedsKnownAtom({
  ...input,
  chatsKnownAtom: allEnvironmentShellsBootstrappedAtom,
});
