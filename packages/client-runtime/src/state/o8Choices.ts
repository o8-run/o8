import {
  O8_CHOICES_WS_METHODS,
  type O8ChoiceSet,
  type O8ChoiceSwitch,
} from "@oper8/contracts/o8Choices";
import type * as Atom from "effect/reactivity/Atom";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

/** The choices agents made in a chat: live per chat, plus switching some of them. */
export function createO8ChoicesAtoms<R, E>(runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>) {
  return {
    live: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:o8-choices:live",
      tag: O8_CHOICES_WS_METHODS.subscribe,
    }),
    switch: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:o8-choices:switch",
      tag: O8_CHOICES_WS_METHODS.switch,
    }),
  };
}

/** What the person tapped but has not sent yet, by the choice's title. */
export type O8ChoiceTaps = Readonly<Record<string, string>>;

/** The tapped choices that differ from what holds now; tapping back to it takes one off. */
export const o8ChoiceSwitches = (
  set: O8ChoiceSet,
  taps: O8ChoiceTaps,
): ReadonlyArray<O8ChoiceSwitch> =>
  set.choices.flatMap(({ title, now }) => {
    const to = taps[title];
    return to === undefined || to === now ? [] : [{ title, to }];
  });
