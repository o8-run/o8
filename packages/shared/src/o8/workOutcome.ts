export interface TestOutcome {
  readonly passed: number;
  readonly failed: number;
}

/** A runner prints its verdict last. */
const OUTPUT_TAIL_LENGTH = 6_000;
const ANSI_PATTERN = /\u001B\[[0-9;]*m/g;
const TEST_COMMAND_PATTERN = /(?:^|[^a-z])(?:tests?|vitest|jest|pytest|playwright|mocha|xctest)\b/i;

const lastMatch = (text: string, pattern: RegExp): RegExpMatchArray | undefined =>
  [...text.matchAll(pattern)].at(-1);

const count = (value: string | undefined): number => (value === undefined ? 0 : Number(value));

/**
 * The counts in a test runner's own summary line. Only whole summary lines count, and only for a
 * command that names a test run, so a log or a source file that quotes one is not a result.
 */
export function readTestOutcome(command: string, output: string | undefined): TestOutcome | null {
  if (!output || !TEST_COMMAND_PATTERN.test(command)) return null;
  const tail = output.slice(-OUTPUT_TAIL_LENGTH).replace(ANSI_PATTERN, "");

  // Vitest: "Tests  1 failed | 71 passed | 3 skipped (75)".
  const vitest = lastMatch(
    tail,
    /^[ \t]*Tests[ \t]+(?:(\d+) failed(?: \| )?)?(?:(\d+) passed)?[^\n()]*\(\d+\)[ \t]*$/gm,
  );
  if (vitest) {
    const failed = count(vitest[1]);
    // A file that cannot load fails without a failed test, so its passes are not the verdict.
    if (failed === 0 && /^[ \t]*Test Files[ \t]+\d+ failed/m.test(tail)) return null;
    return result(count(vitest[2]), failed);
  }

  // Jest: "Tests:  1 failed, 2 skipped, 9 passed, 12 total".
  const jest = lastMatch(tail, /^Tests:[ \t]+([^\n]*\d+ total)[ \t]*$/gm);
  if (jest) {
    return result(
      count(/(\d+) passed/.exec(jest[1]!)?.[1]),
      count(/(\d+) failed/.exec(jest[1]!)?.[1]),
    );
  }

  // Node: "ℹ pass 45" and "ℹ fail 0", or "# pass 45" when it prints TAP.
  const nodePass = lastMatch(tail, /^(?:ℹ|#) pass (\d+)[ \t]*$/gm);
  if (nodePass) {
    return result(count(nodePass[1]), count(lastMatch(tail, /^(?:ℹ|#) fail (\d+)[ \t]*$/gm)?.[1]));
  }

  // Cargo prints one line for each test binary.
  const cargo = [...tail.matchAll(/^test result: \w+\. (\d+) passed; (\d+) failed;/gm)];
  if (cargo.length > 0) {
    return result(
      cargo.reduce((sum, match) => sum + count(match[1]), 0),
      cargo.reduce((sum, match) => sum + count(match[2]), 0),
    );
  }

  // Pytest: "=== 1 failed, 9 passed in 0.12s ===", or the same without the rules when quiet.
  const pytest = lastMatch(
    tail,
    /^(?:=+ )?((?:\d+ \w+, )*\d+ \w+) in [\d.]+s(?: \([\d:]+\))?(?: =+)?[ \t]*$/gm,
  );
  if (pytest) {
    return result(
      count(/(\d+) passed/.exec(pytest[1]!)?.[1]),
      count(/(\d+) failed/.exec(pytest[1]!)?.[1]),
    );
  }

  // Playwright: "  2 failed" on its own line, then "  9 passed (6.1s)".
  const playwright = lastMatch(tail, /^[ \t]+(\d+) passed \([\d.]+(?:ms|s|m)\)[ \t]*$/gm);
  if (playwright) {
    return result(
      count(playwright[1]),
      count(lastMatch(tail, /^[ \t]+(\d+) failed[ \t]*$/gm)?.[1]),
    );
  }
  return null;
}

const result = (passed: number, failed: number): TestOutcome | null =>
  passed + failed > 0 ? { passed, failed } : null;

/** Lines a unified diff adds and removes, without its file headers. */
export function countDiffLines(diff: string): { additions: number; deletions: number } {
  let additions = 0;
  let deletions = 0;
  let inHunk = false;
  for (let start = 0; start < diff.length;) {
    const newline = diff.indexOf("\n", start);
    const end = newline === -1 ? diff.length : newline;
    const first = diff[start];
    if (first === "@" && diff.startsWith("@@", start)) inHunk = true;
    else if (first === "d" && diff.startsWith("diff --git ", start)) inHunk = false;
    else if (inHunk && first === "+") additions += 1;
    else if (inHunk && first === "-") deletions += 1;
    start = end + 1;
  }
  return { additions, deletions };
}
