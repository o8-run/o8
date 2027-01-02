import { ProjectId, ThreadId } from "@oper8/contracts/baseSchemas";
import type { O8ReviewFinding, O8ReviewLoop, O8ReviewRound } from "@oper8/contracts/o8ReviewLoop";
import { describe, expect, it } from "vite-plus/test";

import { describeO8Review, o8ReviewHeadline, readO8Review } from "./o8Reviews.ts";

const AT = "2026-12-10T00:00:00.000Z";
const found = (id: string, severity: O8ReviewFinding["severity"]): O8ReviewFinding => ({
  id,
  severity,
  title: id,
  detail: "",
});
const round = (input: Partial<O8ReviewRound> & Pick<O8ReviewRound, "round">): O8ReviewRound => ({
  reviewedSha: `sha-${input.round}`,
  verdict: "changes",
  summary: "",
  findings: [],
  fixes: [],
  startedAt: AT,
  reviewedAt: AT,
  fixedAt: null,
  ...input,
});
const loop = (input: Partial<O8ReviewLoop>): O8ReviewLoop => ({
  id: "github.com/owner/repo#2",
  projectId: ProjectId.make("project"),
  authorThreadId: ThreadId.make("author"),
  reviewerThreadId: ThreadId.make("reviewer"),
  reviewerModel: null,
  host: "github.com",
  repository: "owner/repo",
  number: 2,
  url: "https://github.com/owner/repo/pull/2",
  title: "Add max()",
  status: "awaiting-approval",
  readyReason: "rounds-ran-out",
  headSha: "sha-2",
  rounds: [
    round({
      round: 1,
      findings: [found("a", "major"), found("b", "minor"), found("c", "minor")],
      fixes: [
        { findingId: "a", outcome: "fixed", how: "" },
        { findingId: "b", outcome: "declined", how: "" },
      ],
    }),
    round({ round: 2, findings: [found("d", "minor"), found("e", "blocker")] }),
  ],
  maxRounds: 2,
  extraRounds: 0,
  pending: null,
  error: null,
  mergedSha: null,
  createdAt: AT,
  updatedAt: AT,
  ...input,
});

const statesOf = (review: O8ReviewLoop) => {
  const { now, earlier } = readO8Review(review);
  const states = ({ points }: NonNullable<typeof now>) =>
    points.map(({ finding, state }) => `${finding.id} ${state}`);
  return { now: now === null ? null : states(now), earlier: earlier.map(states) };
};
const beingRead = [...loop({}).rounds, round({ round: 3, verdict: null, reviewedAt: null })];

describe("a review as its owner reads it", () => {
  it("puts what is left first, and what a later round dropped behind it", () => {
    expect(o8ReviewHeadline(loop({}))).toEqual({ says: "left", count: 2 });
    expect(statesOf(loop({}))).toEqual({
      now: ["e open", "d open"],
      earlier: [["a fixed", "b declined", "c settled"]],
    });
  });

  it("does not call a finding open while newer commits may have settled it", () => {
    const pushed = loop({ newerSha: "sha-3" });
    expect(o8ReviewHeadline(pushed)).toEqual({ says: "changed-since" });
    expect(describeO8Review(pushed)).toMatchObject({ changed: true });
    expect(statesOf(pushed).now).toEqual(["e checking", "d checking"]);

    const reading = loop({ status: "reviewing", readyReason: null, rounds: beingRead });
    expect(o8ReviewHeadline(reading)).toEqual({ says: "checking-fixes" });
    expect(statesOf(reading).now).toEqual(["e checking", "d checking"]);
  });

  it("offers a pass with small notes as one that may merge", () => {
    const passed = loop({ readyReason: "passed" });
    expect(o8ReviewHeadline(passed)).toEqual({ says: "small-left", count: 2 });
    expect(describeO8Review(passed).risk).toBeNull();
  });
});
