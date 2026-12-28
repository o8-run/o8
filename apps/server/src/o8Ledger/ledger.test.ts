import { describe, expect, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";

import * as ServerConfig from "../config.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as Ledger from "./ledger.ts";

const at = "2026-12-02T10:00:00.000Z";
const later = "2026-12-02T11:00:00.000Z";
const empty = Ledger.emptyLedger("/repo");

const check = (status: "passed" | "failed" | "skipped", evidence = "12 passed") => ({
  at: later,
  status,
  evidence,
});

describe("features", () => {
  const { ledger } = Ledger.addFeature(empty, { id: "f-1", at, title: "Sign in" });

  it("start failing", () => {
    expect(ledger.features[0]?.status).toBe("failing");
  });

  it.effect("pass only with proof", () =>
    Effect.gen(function* () {
      const refused = yield* Effect.flip(
        Ledger.verifyFeature(ledger, { featureId: "f-1", verification: check("passed", "  ") }),
      );
      expect(refused.message).toContain("Proof is required");
      const { feature } = yield* Ledger.verifyFeature(ledger, {
        featureId: "f-1",
        verification: check("passed"),
      });
      expect(feature.status).toBe("passing");
      expect(feature.verifications).toHaveLength(1);
    }),
  );

  it.effect("fall back to failing on a failed check, and stay put on a skipped one", () =>
    Effect.gen(function* () {
      const passing = (yield* Ledger.verifyFeature(ledger, {
        featureId: "f-1",
        verification: check("passed"),
      })).ledger;
      const skipped = yield* Ledger.verifyFeature(passing, {
        featureId: "f-1",
        verification: check("skipped", "no device"),
      });
      expect(skipped.feature.status).toBe("passing");
      const failed = yield* Ledger.verifyFeature(passing, {
        featureId: "f-1",
        verification: check("failed", "1 failed"),
      });
      expect(failed.feature.status).toBe("failing");
    }),
  );

  it("sort failing first, then by priority", () => {
    const features = [
      { ...ledger.features[0]!, id: "a", status: "passing" as const, priority: 1 },
      { ...ledger.features[0]!, id: "b", status: "failing" as const, priority: 50 },
      { ...ledger.features[0]!, id: "c", status: "failing" as const, priority: 5 },
      { ...ledger.features[0]!, id: "d", status: "blocked" as const, priority: 1 },
    ];
    expect(Ledger.sortFeatures(features).map((feature) => feature.id)).toEqual([
      "c",
      "b",
      "d",
      "a",
    ]);
  });
});

describe("problems", () => {
  it.effect("open with a title and symptom, and reopen when they come back", () =>
    Effect.gen(function* () {
      const untitled = yield* Effect.flip(
        Ledger.recordProblem(empty, { id: "p-1", at, evidence: "log" }),
      );
      expect(untitled.message).toContain("title");
      const opened = yield* Ledger.recordProblem(empty, {
        id: "p-1",
        at,
        title: "Flaky relay test",
        symptom: "Times out on CI",
        evidence: "run 1",
      });
      const closed = yield* Ledger.updateProblem(opened.ledger, {
        at,
        problemId: "p-1",
        remedy: { description: "Raised the timeout", outcome: "worked" },
        close: { status: "fixed", evidence: "20 green runs" },
      });
      expect(closed.problem.status).toBe("fixed");
      expect(closed.problem.closure?.evidence).toBe("20 green runs");
      const back = yield* Ledger.recordProblem(closed.ledger, {
        id: "p-2",
        at: later,
        problemId: "p-1",
        evidence: "run 40",
      });
      expect(back.problem.status).toBe("open");
      expect(back.problem.closure).toBeUndefined();
      expect(back.problem.occurrences).toHaveLength(2);
      expect(back.problem.remedies).toHaveLength(1);
    }),
  );

  it.effect("close only with proof", () =>
    Effect.gen(function* () {
      const opened = yield* Ledger.recordProblem(empty, {
        id: "p-1",
        at,
        title: "t",
        symptom: "s",
        evidence: "e",
      });
      const refused = yield* Effect.flip(
        Ledger.updateProblem(opened.ledger, {
          at,
          problemId: "p-1",
          close: { status: "verified", evidence: "" },
        }),
      );
      expect(refused.message).toContain("proof");
    }),
  );
});

describe("harness", () => {
  const measure = (
    ledger: Ledger.Ledger,
    baselineScore: number,
    enabledScore: number,
    sampleCount: number,
  ) => ({
    ...ledger,
    measurements: [
      ...ledger.measurements,
      {
        at,
        componentKey: "skill:review",
        modelId: "opus",
        baselineScore,
        enabledScore,
        sampleCount,
      },
    ],
  });

  it("weights lift by samples", () => {
    const ledger = measure(measure(empty, 0.5, 0.6, 10), 0.5, 0.4, 30);
    const [status] = Ledger.componentStatuses(ledger, {});
    expect(status?.samples).toBe(40);
    expect(status?.weightedLift).toBeCloseTo((0.1 * 10 - 0.1 * 30) / 40);
    expect(status?.lifecycle).toBe("retained");
  });

  it.effect("retire only from shadow_only with enough samples and no lift", () =>
    Effect.gen(function* () {
      const flat = measure(empty, 0.5, 0.5, 25);
      const retire = {
        at,
        componentKey: "skill:review",
        modelId: "opus",
        lifecycle: "retired" as const,
        reason: "no lift",
      };
      const notShadow = yield* Effect.flip(Ledger.transitionComponent(flat, retire));
      expect(notShadow.message).toContain("shadow_only");
      const shadow = yield* Ledger.transitionComponent(flat, {
        ...retire,
        lifecycle: "shadow_only",
      });
      expect(shadow.status.recommendation).toContain("can be retired");
      const retired = yield* Ledger.transitionComponent(shadow.ledger, retire);
      expect(retired.status.lifecycle).toBe("retired");

      const thin = yield* Ledger.transitionComponent(measure(empty, 0.5, 0.5, 5), {
        ...retire,
        lifecycle: "shadow_only",
      });
      const tooFew = yield* Effect.flip(Ledger.transitionComponent(thin.ledger, retire));
      expect(tooFew.message).toContain("samples");
    }),
  );
});

describe("store", () => {
  const layer = GitVcsDriver.layer.pipe(
    Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "o8-ledger-test-" })),
    Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );

  it.effect("shares one ledger between a repository and its worktrees", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const git = yield* GitVcsDriver.GitVcsDriver;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: "o8-ledger-repo-" });
      const run = (cwd: string, args: ReadonlyArray<string>) =>
        git.execute({ operation: "O8Ledger.test", cwd, args });
      const repo = `${root}/repo`;
      yield* fs.makeDirectory(repo);
      yield* run(repo, ["init", "-q", "-b", "main"]);
      yield* run(repo, [
        "-c",
        "user.name=t",
        "-c",
        "user.email=t@t",
        "commit",
        "-q",
        "--allow-empty",
        "-m",
        "init",
      ]);
      yield* run(repo, ["worktree", "add", "-q", `${root}/side`, "-b", "side"]);

      const added = yield* Ledger.change(repo, (ledger, { at, id }) =>
        Effect.succeed(Ledger.addFeature(ledger, { at, id: `f-${id}`, title: "Sign in" })),
      );
      const fromWorktree = yield* Ledger.read(`${root}/side`);
      expect(fromWorktree.features.map((feature) => feature.id)).toEqual([added.feature.id]);
      expect(yield* fs.realPath(fromWorktree.repository)).toBe(yield* fs.realPath(repo));

      const refused = yield* Effect.flip(Ledger.read(root));
      expect(refused.message).toContain("not in a Git repository");
    }).pipe(Effect.scoped, Effect.provide(layer)),
  );
});
