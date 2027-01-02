// oxlint-disable effecttsgo/node-builtin-import -- reads server.ts source as plain text.
import * as NodeFS from "node:fs";

import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { AnalyticsService } from "./AnalyticsService.ts";
import * as O8NoAnalytics from "./o8NoAnalytics.ts";

describe("oper8 analytics", () => {
  it.effect("drops every event", () =>
    Effect.gen(function* () {
      const analytics = yield* AnalyticsService;
      yield* analytics.recordOwners([], "server");
      yield* analytics.flush;
      expect(yield* analytics.record("app.opened", { a: 1 })).toBe(false);
    }).pipe(Effect.provide(O8NoAnalytics.layer)),
  );

  it("is the analytics the server runs with", () => {
    const server = NodeFS.readFileSync(new URL("../server.ts", import.meta.url), "utf8");
    expect(server).toContain("Layer.provideMerge(O8NoAnalytics.layer)");
    expect(server).not.toContain("AnalyticsService.layer");
  });
});
