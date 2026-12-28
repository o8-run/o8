import { TrimmedNonEmptyString } from "@oper8/contracts/baseSchemas";
import { TelemetryLockedError } from "@oper8/contracts/server";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import { AnalyticsService } from "./AnalyticsService.ts";

const lockDetail = TrimmedNonEmptyString.make("oper8");
const status = {
  effectiveTier: "off",
  configuredTier: "off",
  lockedBy: "environment",
  lockDetail,
} as const;

/**
 * oper8 collects no usage data and sends none, in every build and every run: the
 * server gets this in place of the analytics service, so no ingest client is ever built. Event
 * calls stay in the code, and each one is dropped here.
 */
export const layer = Layer.succeed(
  AnalyticsService,
  AnalyticsService.of({
    status: Effect.succeed(status),
    statusChanges: Stream.make(status),
    record: Effect.fn("AnalyticsService.record")(() => Effect.succeed(false)),
    recordError: Effect.fn("AnalyticsService.recordError")(() => Effect.succeed(false)),
    setTier: Effect.fn("AnalyticsService.setTier")(() =>
      Effect.fail(
        new TelemetryLockedError({ lockedBy: "environment", lockDetail, effectiveTier: "off" }),
      ),
    ),
    flush: Effect.void,
    recordOwners: Effect.fn("AnalyticsService.recordOwners")(() => Effect.void),
    watchOwners: Effect.fn("AnalyticsService.watchOwners")(() => Effect.void),
  }),
);
