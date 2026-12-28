import { describe, expect, it } from "vite-plus/test";

import { summarizeThreadCosts, turnUsage, type ThreadTurnRow } from "./threadCosts.ts";

const turn = (threadId: string, usage: object | null, completedAt = "2026-11-30T01:00:00Z") =>
  ({
    threadId,
    title: threadId,
    projectId: "project",
    parentThreadId: null,
    completedAt,
    usageJson: usage === null ? null : JSON.stringify(usage),
    model: "fallback-model",
  }) satisfies ThreadTurnRow;

describe("thread costs", () => {
  it("splits cache reads and writes out of a turn's input", () => {
    expect(
      turnUsage(
        turn("a", {
          inputTokens: 1000,
          cachedInputTokens: 700,
          cacheCreationTokens: 100,
          outputTokens: 50,
          reasoningTokens: 20,
          models: ["model-a"],
        }),
      ),
    ).toEqual({
      model: "model-a",
      totals: {
        uncachedInputTokens: 200,
        cachedInputTokens: 700,
        cacheCreationTokens: 100,
        outputTokens: 50,
        reasoningTokens: 20,
      },
    });
  });

  it("skips turns that did no model work", () => {
    expect(turnUsage(turn("a", null))).toBeNull();
    expect(
      turnUsage(turn("a", { localCommand: true, inputTokens: 5, outputTokens: 5 })),
    ).toBeNull();
    expect(turnUsage({ usageJson: "{broken", model: null })).toBeNull();
  });

  it("ranks threads by cost and keeps unpriced turns visible", () => {
    const rows = [
      turn("cheap", { inputTokens: 10, outputTokens: 10, models: ["priced"] }),
      turn(
        "dear",
        { inputTokens: 1000, outputTokens: 1000, models: ["priced"] },
        "2026-11-30T02:00:00Z",
      ),
      turn(
        "dear",
        { inputTokens: 1000, outputTokens: 1000, models: ["priced"] },
        "2026-11-30T03:00:00Z",
      ),
      turn("unknown", { inputTokens: 500, outputTokens: 500, models: ["mystery"] }),
    ];
    const summary = summarizeThreadCosts(
      rows,
      (model, totals) =>
        model === "priced" ? (totals.uncachedInputTokens + totals.outputTokens) / 1000 : null,
      2,
    );
    expect(summary.threadCount).toBe(3);
    expect(summary.totalCostUsd).toBeCloseTo(4.02);
    expect(summary.rows.map((row) => row.threadId)).toEqual(["dear", "cheap"]);
    expect(summary.rows[0]).toMatchObject({
      turns: 2,
      costUsd: 4,
      lastTurnAt: "2026-11-30T03:00:00Z",
      models: ["priced"],
    });
    const everything = summarizeThreadCosts(rows, () => null);
    expect(everything.rows.find((row) => row.threadId === "unknown")).toMatchObject({
      unpricedTurns: 1,
      costUsd: 0,
      inputTokens: 500,
    });
  });
});
