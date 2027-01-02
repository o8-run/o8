import { RunId, ThreadId } from "@oper8/contracts/baseSchemas";
import { expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";

import { type CostTurn, jobCostsOf } from "./jobCosts.ts";
import { countsAs, heldUntil, limitLevel, limitsText, readPlanLimits } from "./limitRules.ts";

const now = Date.parse("2027-02-10T12:00:00.000Z");
const HOUR = 3_600_000;
const iso = (at: number) => DateTime.formatIso(DateTime.makeUnsafe(at));

const limits = (input: {
  readonly week: number;
  readonly weekLeftHours: number;
  readonly session?: number;
  readonly at?: number;
}) => {
  const at = input.at ?? now;
  return readPlanLimits(
    [
      {
        id: "five_hour",
        kind: "session",
        label: "Session",
        windowDurationMins: 300,
        usedPercent: input.session ?? 10,
        resetsAt: iso(at + 2 * HOUR),
      },
      {
        id: "seven_day_fable",
        kind: "weekly",
        label: "Fable",
        windowDurationMins: 10_080,
        usedPercent: 99,
        resetsAt: iso(at + input.weekLeftHours * HOUR),
      },
      {
        id: "seven_day",
        kind: "weekly",
        label: "Weekly",
        windowDurationMins: 10_080,
        usedPercent: input.week,
        resetsAt: iso(at + input.weekLeftHours * HOUR),
      },
    ],
    at,
  );
};

it.each([
  ["an even pace", { week: 50, weekLeftHours: 84 }, "normal"],
  ["most of the week used early", { week: 80, weekLeftHours: 84 }, "low"],
  ["a full session", { week: 50, weekLeftHours: 84, session: 90 }, "low"],
  ["97% used with the reset in under 3 hours", { week: 97, weekLeftHours: 2.7 }, "normal"],
  ["97% used with the reset in 2 days", { week: 97, weekLeftHours: 48 }, "low"],
  ["80% used with the reset in 20 hours", { week: 80, weekLeftHours: 20 }, "spare"],
  ["half left with the reset in 8 hours", { week: 50, weekLeftHours: 8 }, "spare"],
  ["half left with the reset days away", { week: 50, weekLeftHours: 60 }, "normal"],
] as const)("reads %s", (_name, input, level) => {
  expect(limitLevel(limits(input), now).type).toBe(level);
});

it("holds a job until the reset, starts it now when there is room, and beats the end of a promotion", () => {
  const low = limits({ week: 80, weekLeftHours: 84 });
  expect(heldUntil(low, "claudeAgent", now)).toBe(now + 84 * HOUR + 120_000);
  expect(heldUntil(limits({ week: 50, weekLeftHours: 8 }), "claudeAgent", now)).toBeNull();
  const holiday = Date.parse("2027-01-02T12:00:00.000Z");
  const across = limits({ week: 50, weekLeftHours: 84, at: holiday });
  expect(heldUntil(across, "claudeAgent", holiday)).toBe(Date.parse("2027-01-03T20:00:00.000Z"));
  expect(heldUntil(across, "codex", holiday)).toBe(holiday + 84 * HOUR + 120_000);
});

it("tells an agent to hold heavy work only when it is low, and nothing without limits", () => {
  const text = (input: Parameters<typeof limits>[0]) =>
    limitsText({
      provider: "Claude",
      driver: "claudeAgent",
      limits: limits(input),
      now,
      time: iso,
    }) ?? "";
  expect(text({ week: 80, weekLeftHours: 84 })).toContain("o8_hold_job");
  expect(text({ week: 50, weekLeftHours: 84 })).not.toContain("o8_hold_job");
  expect(text({ week: 50, weekLeftHours: 8 })).toContain("Do heavy work now");
  expect(text({ week: 97, weekLeftHours: 2.7 })).toContain("Don't hold or trim work");
  expect(
    limitsText({
      provider: "Cursor",
      driver: "cursor",
      limits: readPlanLimits([], now),
      now,
      time: iso,
    }),
  ).toBeNull();
});

it("gives a job its helpers' cost, on its own account only, and says when some is missing", () => {
  const chat = ThreadId.make("chat");
  const run = (id: string, hour: number) => ({
    runId: RunId.make(id),
    instanceId: "claudeAgent",
    startedAt: iso(now + hour * HOUR),
  });
  const turn = (input: Partial<CostTurn> & { readonly hour: number; readonly tokens?: number }) => {
    const { hour, tokens, ...rest } = input;
    return {
      threadId: chat,
      runId: null,
      instanceId: "claudeAgent",
      startedAt: iso(now + hour * HOUR),
      completedAt: iso(now + hour * HOUR + 60_000),
      model: "opus",
      usageJson:
        tokens === undefined
          ? null
          : JSON.stringify({ usageStatus: "complete", inputTokens: tokens, outputTokens: 0 }),
      ...rest,
    } satisfies CostTurn;
  };
  const jobs = jobCostsOf({
    threadId: chat,
    runs: [run("one", 0), run("two", 2)],
    turns: [
      turn({ runId: RunId.make("one"), hour: 0, tokens: 100 }),
      turn({ threadId: ThreadId.make("helper"), hour: 1, tokens: 300 }),
      turn({ threadId: ThreadId.make("other"), instanceId: "codex", hour: 1, tokens: 500 }),
      turn({ runId: RunId.make("two"), hour: 2, tokens: 50 }),
      turn({ runId: RunId.make("two"), hour: 3 }),
    ],
    price: (_model, totals) => totals.uncachedInputTokens / 100,
    countsAs: (_instanceId, at) => countsAs("claudeAgent", at),
    onePercent: () => 2,
  });
  expect(jobs).toEqual([
    { runId: "one", weekPercent: 2, usd: 9, atLeast: false, helpers: 2 },
    { runId: "two", weekPercent: 0.25, usd: 0.5, atLeast: true, helpers: 0 },
  ]);
});
