import type { EnvironmentId } from "@oper8/contracts/baseSchemas";
import {
  O8_ASK_RECENT_MS,
  O8_ASK_WS_METHODS,
  type O8Ask,
  type O8AskState,
} from "@oper8/contracts/o8Ask";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { minuteAtom } from "./minuteAtom.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

/** When the last thing about an ask happened. */
export const o8AskChangedAt = (ask: O8Ask): string => ask.endedAt ?? ask.answeredAt ?? ask.askedAt;

export const newestO8AskFirst = (left: O8Ask, right: O8Ask): number =>
  o8AskChangedAt(right).localeCompare(o8AskChangedAt(left));

export interface EnvironmentO8Ask extends O8Ask {
  readonly environmentId: EnvironmentId;
}

/** What went ahead without a card in the last day, on every connected computer, newest first. */
export function createO8DoneForYouAtom(input: {
  readonly connectedEnvironmentIdsAtom: Atom.Atom<ReadonlyArray<EnvironmentId>>;
  readonly recentAsksAtom: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<AsyncResult.AsyncResult<O8AskState, unknown>>;
}) {
  return Atom.make((get): ReadonlyArray<EnvironmentO8Ask> => {
    const now = Date.parse(get(minuteAtom));
    return get(input.connectedEnvironmentIdsAtom)
      .flatMap((environmentId) =>
        (
          AsyncResult.getOrElse(get(input.recentAsksAtom(environmentId)), () => null)?.asks ?? []
        ).map((ask) => ({ ...ask, environmentId })),
      )
      .filter(
        (ask) =>
          ask.withoutCard === true && now - Date.parse(o8AskChangedAt(ask)) < O8_ASK_RECENT_MS,
      )
      .sort(newestO8AskFirst);
  });
}

/** What agents asked a yes for, per environment, the owner's undo, and what they want asked. */
export function createO8AskAtoms<R, E>(runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>) {
  return {
    live: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:o8-ask:live",
      tag: O8_ASK_WS_METHODS.subscribe,
    }),
    undo: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:o8-ask:undo",
      tag: O8_ASK_WS_METHODS.undo,
    }),
    setOnlyFinal: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:o8-ask:set-only-final",
      tag: O8_ASK_WS_METHODS.setOnlyFinal,
    }),
  };
}
