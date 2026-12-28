import { O8_SKILL_OFFERS_WS_METHODS } from "@oper8/contracts/o8SkillOffers";
import type * as Atom from "effect/reactivity/Atom";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

/** Offers to save a repeated request as a skill: live per environment, plus the answers to one. */
export function createO8SkillOffersAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    live: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:o8-skill-offers:live",
      tag: O8_SKILL_OFFERS_WS_METHODS.subscribe,
    }),
    save: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:o8-skill-offers:save",
      tag: O8_SKILL_OFFERS_WS_METHODS.save,
    }),
    dismiss: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:o8-skill-offers:dismiss",
      tag: O8_SKILL_OFFERS_WS_METHODS.dismiss,
    }),
    setEnabled: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:o8-skill-offers:set-enabled",
      tag: O8_SKILL_OFFERS_WS_METHODS.setEnabled,
    }),
  };
}
