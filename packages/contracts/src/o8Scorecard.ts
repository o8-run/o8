/**
 * What oper8's reviews caught and what each finished change cost, worked out when someone looks.
 * Money is what the tokens cost at list price, not what a subscription charges.
 */
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";

import { AuthOrchestrationReadScope, EnvironmentAuthorizationError } from "./auth.ts";
import { IsoDateTime, NonNegativeInt, PositiveInt, ProjectId, ThreadId } from "./baseSchemas.ts";

/** Null is not known, never free. */
const Usd = Schema.NullOr(Schema.Finite);

export const O8ScorecardCost = Schema.Struct({
  usd: Usd,
  /** Some of its turns reported no usage or have no price, so it cost at least this. */
  atLeast: Schema.Boolean,
});
export type O8ScorecardCost = typeof O8ScorecardCost.Type;

/** One pull request the loop reviewed. */
export const O8ScorecardChange = Schema.Struct({
  projectId: ProjectId,
  host: Schema.String,
  repository: Schema.String,
  number: PositiveInt,
  url: Schema.String,
  title: Schema.String,
  /** Null when no chat here wrote it. */
  authorThreadId: Schema.NullOr(ThreadId),
  reviewerThreadId: Schema.NullOr(ThreadId),
  /** The model behind most of the author's part. */
  authorModel: Schema.NullOr(Schema.String),
  reviewerModel: Schema.NullOr(Schema.String),
  /** A blocker or a major finding in any round. */
  serious: Schema.Boolean,
  mustFix: Schema.Boolean,
  merged: Schema.Boolean,
  mergedItself: Schema.Boolean,
  /** Merged while the loop still had a review or a second look to do. */
  mergedEarly: Schema.Boolean,
  /** From the start of the review; null until it merges. */
  minutesToMerge: Schema.NullOr(Schema.Finite),
  author: O8ScorecardCost,
  reviewer: O8ScorecardCost,
});
export type O8ScorecardChange = typeof O8ScorecardChange.Type;

export const O8ScorecardModel = Schema.Struct({
  model: Schema.String,
  changes: NonNegativeInt,
  serious: NonNegativeInt,
  mustFix: NonNegativeInt,
  /** The middle cost, of the changes whose whole cost is known. */
  usualUsd: Usd,
});
export type O8ScorecardModel = typeof O8ScorecardModel.Type;

export const O8Scorecard = Schema.Struct({
  /** Newest first. */
  changes: Schema.Array(O8ScorecardChange),
  usualMinutesToMerge: Schema.NullOr(Schema.Finite),
  /** Merged changes whose whole cost is known. The middle ones below are theirs. */
  costed: NonNegativeInt,
  usualUsd: Usd,
  usualAuthorUsd: Usd,
  usualReviewerUsd: Usd,
  /** What all the reviews cost, for each pull request with a serious problem caught. */
  usdPerSerious: O8ScorecardCost,
  /** By the model that reviewed. */
  reviewers: Schema.Array(O8ScorecardModel),
  /** Merged changes, by the model that wrote them. */
  authors: Schema.Array(O8ScorecardModel),
});
export type O8Scorecard = typeof O8Scorecard.Type;

export const O8ScorecardReadInput = Schema.Struct({
  projectId: Schema.optional(ProjectId),
  /** Only pull requests whose review started since. */
  since: Schema.optional(IsoDateTime),
});
export type O8ScorecardReadInput = typeof O8ScorecardReadInput.Type;

export class O8ScorecardError extends Schema.TaggedError<O8ScorecardError>()("O8ScorecardError", {
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return "The scorecard could not be read.";
  }
}

export const O8_SCORECARD_WS_METHODS = { read: "o8Scorecard.read" } as const;

export const O8ScorecardRpcs = [
  Rpc.make(O8_SCORECARD_WS_METHODS.read, {
    payload: O8ScorecardReadInput,
    success: O8Scorecard,
    error: Schema.Union([O8ScorecardError, EnvironmentAuthorizationError]),
  }),
] as const;

export const O8_SCORECARD_RPC_SCOPES = {
  [O8_SCORECARD_WS_METHODS.read]: AuthOrchestrationReadScope,
} as const;
