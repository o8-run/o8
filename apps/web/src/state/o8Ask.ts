import { useAtomValue } from "@effect/atom-react";
import { createO8AskAtoms, type EnvironmentO8Ask } from "@oper8/client-runtime/state/o8-ask";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import { connectionAtomRuntime } from "../connection/runtime";
import { environmentSummaries } from "./presentation";

export const o8Ask = createO8AskAtoms(connectionAtomRuntime);

/** What agents asked a yes for, on every connected computer, by the question that carries it. */
export const everyO8AskAtom = Atom.make(
  (get): ReadonlyMap<string, EnvironmentO8Ask> =>
    new Map(
      get(environmentSummaries.connectedEnvironmentIdsAtom).flatMap((environmentId) =>
        (
          AsyncResult.getOrElse(get(o8Ask.live({ environmentId, input: {} })), () => null)?.asks ??
          []
        ).map((ask) => [ask.requestId, { ...ask, environmentId }] as const),
      ),
    ),
);

/** The ask a question carries, when it is one. */
export const useO8Ask = (requestId: string | undefined) => {
  const asks = useAtomValue(everyO8AskAtom);
  return requestId === undefined ? undefined : asks.get(requestId);
};
