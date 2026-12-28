import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSettingsWriteScope,
  EnvironmentAuthorizationError,
} from "./auth.ts";
import { ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";

export const O8SkillOffer = Schema.Struct({
  id: TrimmedNonEmptyString,
  /** The chat that shows the offer. */
  threadId: ThreadId,
  /** The skill's folder and slash name, such as `before-after`. */
  skill: TrimmedNonEmptyString,
  /** Completes "You've asked for", such as `a before and after`. */
  job: TrimmedNonEmptyString,
  times: Schema.Int,
  thisWeek: Schema.Boolean,
  status: Schema.Literals(["offered", "saving", "saved", "failed"]),
});
export type O8SkillOffer = typeof O8SkillOffer.Type;

export const O8SkillOffersState = Schema.Struct({
  enabled: Schema.Boolean,
  offers: Schema.Array(O8SkillOffer),
});
export type O8SkillOffersState = typeof O8SkillOffersState.Type;

export class O8SkillOffersError extends Schema.TaggedError<O8SkillOffersError>()(
  "O8SkillOffersError",
  { message: TrimmedNonEmptyString },
) {}

export const O8_SKILL_OFFERS_WS_METHODS = {
  subscribe: "o8SkillOffers.subscribe",
  save: "o8SkillOffers.save",
  dismiss: "o8SkillOffers.dismiss",
  setEnabled: "o8SkillOffers.setEnabled",
} as const;

const SkillOffersRpcError = Schema.Union([O8SkillOffersError, EnvironmentAuthorizationError]);
const OfferInput = Schema.Struct({ offerId: TrimmedNonEmptyString });

export const O8SkillOffersRpcs = [
  Rpc.make(O8_SKILL_OFFERS_WS_METHODS.subscribe, {
    payload: Schema.Struct({}),
    success: O8SkillOffersState,
    error: SkillOffersRpcError,
    stream: true,
  }),
  /** Starts writing the skill and returns; the offer's status says how it went. */
  Rpc.make(O8_SKILL_OFFERS_WS_METHODS.save, {
    payload: OfferInput,
    error: SkillOffersRpcError,
  }),
  /** Turns an open offer down for a month, or clears one that is done. */
  Rpc.make(O8_SKILL_OFFERS_WS_METHODS.dismiss, {
    payload: OfferInput,
    error: SkillOffersRpcError,
  }),
  Rpc.make(O8_SKILL_OFFERS_WS_METHODS.setEnabled, {
    payload: Schema.Struct({ enabled: Schema.Boolean }),
    error: SkillOffersRpcError,
  }),
] as const;

export const O8_SKILL_OFFERS_CLIENT_GUARDED_RPC_SCOPES = {
  [O8_SKILL_OFFERS_WS_METHODS.save]: AuthOrchestrationOperateScope,
  [O8_SKILL_OFFERS_WS_METHODS.dismiss]: AuthOrchestrationOperateScope,
  [O8_SKILL_OFFERS_WS_METHODS.setEnabled]: AuthSettingsWriteScope,
} as const;

export const O8_SKILL_OFFERS_RPC_SCOPES = {
  ...O8_SKILL_OFFERS_CLIENT_GUARDED_RPC_SCOPES,
  [O8_SKILL_OFFERS_WS_METHODS.subscribe]: AuthOrchestrationReadScope,
} as const;
