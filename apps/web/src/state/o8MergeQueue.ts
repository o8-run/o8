import { createO8MergeQueuesAtom } from "@oper8/client-runtime/state/o8-merge-queue";

import { o8ReviewLoop } from "./o8ReviewLoop";
import { environmentSummaries } from "./presentation";

/** What is on its way into a branch on every connected computer. */
export const o8MergeQueuesAtom = createO8MergeQueuesAtom({
  connectedEnvironmentIdsAtom: environmentSummaries.connectedEnvironmentIdsAtom,
  openReviewsAtom: (environmentId) => o8ReviewLoop.live({ environmentId, input: { open: true } }),
});
