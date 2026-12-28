import { createO8SkillOffersAtoms } from "@oper8/client-runtime/state/o8-skill-offers";

import { connectionAtomRuntime } from "../connection/runtime";

export const o8SkillOffers = createO8SkillOffersAtoms(connectionAtomRuntime);
