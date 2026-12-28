import { describe, expect, it } from "vite-plus/test";
import { readTestOutcome } from "./workOutcome.ts";

describe("readTestOutcome", () => {
  it.each([
    [
      "vitest",
      "npx vitest run",
      " Test Files  1 failed | 2 passed (3)\n      Tests  1 failed | 71 passed (72)\n",
      { passed: 71, failed: 1 },
    ],
    [
      "jest",
      "npm test",
      "Tests:       1 failed, 2 skipped, 9 passed, 12 total\n",
      { passed: 9, failed: 1 },
    ],
    ["node", "npm test", "ℹ tests 45\nℹ pass 45\nℹ fail 0\n", { passed: 45, failed: 0 }],
    [
      "cargo",
      "cargo test",
      "test result: ok. 3 passed; 0 failed; 0 ignored\ntest result: FAILED. 1 passed; 2 failed; 0 ignored\n",
      { passed: 4, failed: 2 },
    ],
    ["pytest", "pytest -q", "1 failed, 9 passed in 0.12s\n", { passed: 9, failed: 1 }],
    [
      "playwright",
      "playwright test",
      "  2 failed\n    a.spec.ts:3:1\n  9 passed (6.1s)\n",
      { passed: 9, failed: 2 },
    ],
  ])("reads the totals %s prints", (_runner, command, output, outcome) => {
    expect(readTestOutcome(command, output)).toEqual(outcome);
  });

  it("does not report passes when a test file could not load", () => {
    const output = " Test Files  1 failed | 2 passed (3)\n      Tests  71 passed (71)\n";
    expect(readTestOutcome("vitest run", output)).toBeNull();
  });

  it("does not take a quoted result for a test run", () => {
    expect(readTestOutcome("cat run.log", "ℹ pass 45\nℹ fail 0\n")).toBeNull();
  });
});
