import { ProjectId } from "@oper8/contracts/baseSchemas";
import {
  isO8ReviewerModelEligible,
  resolveO8ReviewerModelFamily,
} from "@oper8/contracts/o8ReviewLoop";
import { ProviderDriverKind, ProviderInstanceId } from "@oper8/contracts/providerInstance";
import type { ServerProvider } from "@oper8/contracts/server";
import { SourceControlProviderKind } from "@oper8/contracts/sourceControl";
import { describe, expect, it } from "@effect/vitest";
import * as Option from "effect/Option";

import { fixIdsOf } from "../o8CustomerReports/reportRules.ts";
import {
  decodeReviewOutput,
  isSameCommit,
  nextAfterReview,
  ownerNeededFor,
  pickReviewerModel,
  readyToMergeItself,
} from "./reviewLoopRules.ts";

const provider = (
  instanceId: string,
  driver: string,
  models: ReadonlyArray<{ readonly slug: string; readonly isDefault?: boolean }>,
  ready = true,
) =>
  ({
    instanceId: ProviderInstanceId.make(instanceId),
    driver: ProviderDriverKind.make(driver),
    enabled: true,
    installed: true,
    status: ready ? "ready" : "error",
    auth: { status: "authenticated" },
    models: models.map((model) => ({ ...model, name: model.slug, isCustom: false })),
  }) as unknown as ServerProvider;

const opus = { instanceId: ProviderInstanceId.make("claude"), model: "claude-opus-5-5" };

describe("pickReviewerModel", () => {
  it("prefers a ready provider other than the author's", () => {
    const providers = [
      provider("claude", "claudeAgent", [{ slug: "claude-opus-5-5", isDefault: true }]),
      provider("codex", "codex", [{ slug: "gpt-6" }, { slug: "gpt-6-codex", isDefault: true }]),
    ];
    expect(pickReviewerModel(null, opus, providers)).toEqual({
      instanceId: "codex",
      model: "gpt-6-codex",
    });
  });

  it("falls back to another model of the author's provider when the other is signed out", () => {
    const providers = [
      provider("claude", "claudeAgent", [
        { slug: "claude-opus-5-5", isDefault: true },
        { slug: "claude-sonnet-5-5" },
      ]),
      provider("codex", "codex", [{ slug: "gpt-6", isDefault: true }], false),
    ];
    expect(pickReviewerModel(null, opus, providers)).toEqual({
      instanceId: "claude",
      model: "claude-sonnet-5-5",
    });
  });

  it("uses the project's choice when there is one", () => {
    const chosen = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-6" };
    expect(pickReviewerModel(chosen, opus, [])).toBe(chosen);
  });

  it("restricts reviewers to Claude, Gemini, and Codex families, skipping OpenCode, Pi, and gpt-oss", () => {
    expect(
      resolveO8ReviewerModelFamily(
        { driver: "claudeAgent" },
        { slug: "claude-opus-5-5", name: "Claude Opus 5.5" },
      ),
    ).toBe("claude");
    expect(
      resolveO8ReviewerModelFamily(
        { driver: "antigravity" },
        { slug: "gemini-4-carbon", name: "Gemini 4 Carbon" },
      ),
    ).toBe("gemini");
    expect(
      resolveO8ReviewerModelFamily(
        { driver: "codex" },
        { slug: "gpt-6.3-astra", name: "GPT-6.3 Astra" },
      ),
    ).toBe("codex");
    expect(
      isO8ReviewerModelEligible(
        { driver: "antigravity" },
        { slug: "gpt-oss-120b", name: "GPT-OSS 120B" },
      ),
    ).toBe(false);
    expect(
      isO8ReviewerModelEligible(
        { driver: "opencode" },
        { slug: "anthropic/claude-opus-5-5", name: "Claude Opus 5.5" },
      ),
    ).toBe(false);
    expect(isO8ReviewerModelEligible({ driver: "pi" }, { slug: "pi-default", name: "Pi" })).toBe(
      false,
    );

    const providers = [
      provider("opencode", "opencode", [{ slug: "deepseek-r2", isDefault: true }]),
      provider("pi", "pi", [{ slug: "pi-default", isDefault: true }]),
      provider("claude", "claudeAgent", [{ slug: "claude-opus-5-5", isDefault: true }]),
      provider("antigravity", "antigravity", [
        { slug: "gpt-oss-120b", isDefault: true },
        { slug: "gemini-4-carbon" },
      ]),
    ];
    expect(pickReviewerModel(null, opus, providers)).toEqual({
      instanceId: "antigravity",
      model: "gemini-4-carbon",
    });

    const stalePi = { instanceId: ProviderInstanceId.make("pi"), model: "pi-default" };
    expect(pickReviewerModel(stalePi, opus, providers)).toEqual({
      instanceId: "antigravity",
      model: "gemini-4-carbon",
    });
  });
});

describe("nextAfterReview", () => {
  const loop = { maxRounds: 3, extraRounds: 0 };
  const finding = { id: "r1-1", severity: "major", title: "t", detail: "d" } as const;

  it("waits for the owner when the review passes", () => {
    expect(nextAfterReview(loop, { round: 1, verdict: "pass", findings: [finding] })).toEqual({
      status: "awaiting-approval",
      readyReason: "passed",
    });
  });

  it("sends findings to the author while rounds remain", () => {
    expect(nextAfterReview(loop, { round: 2, verdict: "changes", findings: [finding] })).toEqual({
      status: "fixing",
    });
  });

  it("stops at the round limit, counting rounds the owner added", () => {
    expect(nextAfterReview(loop, { round: 3, verdict: "changes", findings: [finding] })).toEqual({
      status: "awaiting-approval",
      readyReason: "rounds-ran-out",
    });
    expect(
      nextAfterReview(
        { maxRounds: 3, extraRounds: 1 },
        {
          round: 3,
          verdict: "changes",
          findings: [finding],
        },
      ).status,
    ).toBe("fixing");
  });
});

describe("nextAfterReview, efficiency rules", () => {
  const minor = { id: "r1-1", severity: "minor", title: "t", detail: "d" } as const;
  const blocker = { id: "r3-1", severity: "blocker", title: "t", detail: "d" } as const;

  it("passes a review whose findings are all minor", () => {
    expect(
      nextAfterReview(
        { maxRounds: 3, extraRounds: 0 },
        {
          round: 1,
          verdict: "changes",
          findings: [minor],
        },
      ),
    ).toEqual({ status: "awaiting-approval", readyReason: "passed" });
  });

  it("gives an open blocker one more fix round at the limit, and only once", () => {
    expect(
      nextAfterReview(
        { maxRounds: 3, extraRounds: 0 },
        {
          round: 3,
          verdict: "changes",
          findings: [blocker],
        },
      ),
    ).toEqual({ status: "fixing", extraRound: true });
    expect(
      nextAfterReview(
        { maxRounds: 3, extraRounds: 1 },
        {
          round: 4,
          verdict: "changes",
          findings: [blocker],
        },
      ),
    ).toEqual({ status: "awaiting-approval", readyReason: "rounds-ran-out" });
  });
});

describe("decodeReviewOutput", () => {
  it("numbers findings by round", () => {
    const decoded = decodeReviewOutput(
      {
        verdict: "changes",
        summary: "One bug",
        findings: [
          { severity: "blocker", title: "Crash", detail: "Null head", file: "a.ts", line: 3 },
        ],
      },
      2,
    );
    expect(Option.getOrThrow(decoded).findings).toEqual([
      {
        id: "r2-1",
        severity: "blocker",
        title: "Crash",
        detail: "Null head",
        file: "a.ts",
        line: 3,
      },
    ]);
  });

  it("refuses a result that does not fit", () => {
    expect(Option.isNone(decodeReviewOutput({ verdict: "maybe" }, 1))).toBe(true);
  });
});

it("keeps the owner for a stranger's change, a self-review, a draft and a failed check", () => {
  const reviewerModel = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-6" };
  expect(ownerNeededFor({ reviewerModel }, opus)).toBeNull();
  expect(ownerNeededFor({ reviewerModel, reviewOnly: true }, null)).not.toBeNull();
  expect(ownerNeededFor({ reviewerModel: opus }, opus)).not.toBeNull();
  const fixChat = fixIdsOf({ projectId: ProjectId.make("shop"), id: "r1", attempt: 1 });
  expect(ownerNeededFor({ reviewerModel }, opus, undefined, "a chat")).toBeNull();
  expect(ownerNeededFor({ reviewerModel }, opus, undefined, fixChat)).not.toBeNull();

  const check = (status: "success" | "pending" | "failure") => ({
    name: "tests",
    status,
    description: null,
    url: null,
  });
  const open = {
    provider: SourceControlProviderKind.make("github"),
    isDraft: false,
    mergeability: "mergeable" as const,
    checks: [check("success")],
  };
  expect(readyToMergeItself(open)).toBe("merge");
  expect(readyToMergeItself({ ...open, checks: [check("pending")] })).toBe("wait");
  expect(readyToMergeItself({ ...open, checks: [check("pending"), check("failure")] })).toEqual({
    held: "A check did not pass: tests.",
    repair: { kind: "checks", checks: ["tests"] },
  });
  expect(readyToMergeItself({ ...open, mergeability: "unknown" })).toBe("wait");
  expect(readyToMergeItself({ ...open, isDraft: true })).toHaveProperty("held");
  expect(readyToMergeItself({ ...open, reviewDecision: "changes-requested" })).toHaveProperty(
    "held",
  );
});

it("matches a short commit against the full one", () => {
  expect(isSameCommit("abc1234", "abc1234def")).toBe(true);
  expect(isSameCommit("abc1234", "abc1235def")).toBe(false);
});
