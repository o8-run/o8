import type { EnvironmentO8Review, EnvironmentO8RuleOffer } from "@oper8/client-runtime/o8-reviews";
import { createO8ReviewLoopAtoms } from "@oper8/client-runtime/state/o8-review-loop";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import { connectionAtomRuntime } from "../connection/runtime";
import { environmentSummaries } from "./presentation";

export const o8ReviewLoop = createO8ReviewLoopAtoms(connectionAtomRuntime);

/** The reviews of every connected computer. One that cannot answer counts as having none. */
export const everyO8ReviewAtom = Atom.make((get) => {
  const answers = get(environmentSummaries.connectedEnvironmentIdsAtom).map((environmentId) => {
    const result = get(o8ReviewLoop.live({ environmentId, input: {} }));
    return { environmentId, result };
  });
  return {
    isPending: answers.length === 0 || answers.some(({ result }) => AsyncResult.isInitial(result)),
    reviews: answers.flatMap(({ environmentId, result }): ReadonlyArray<EnvironmentO8Review> =>
      (AsyncResult.getOrElse(result, () => null)?.loops ?? []).map((loop) => ({
        environmentId,
        loop,
      })),
    ),
    rules: answers.flatMap(({ environmentId, result }): ReadonlyArray<EnvironmentO8RuleOffer> =>
      (AsyncResult.getOrElse(result, () => null)?.ruleOffers ?? [])
        .filter(({ status }) => status !== "added" && status !== "declined")
        .map((offer) => ({ environmentId, offer })),
    ),
  };
});
