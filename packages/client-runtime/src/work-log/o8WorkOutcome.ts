import type { OrchestrationV2TurnItem } from "@oper8/contracts/orchestrationV2";
import type { TestOutcome } from "@oper8/shared/o8/work-outcome";
import { mSource, msg, part, plural, type M } from "gt-i18n";

/** What a finished step or group of steps came to, beside the sentence that names it. */
export interface WorkOutcome {
  readonly diff?: { readonly additions: number; readonly deletions: number };
  readonly tests?: TestOutcome;
  /** Steps the sentence does not cover. */
  readonly more?: number;
}

interface OutcomeStep {
  readonly item: OrchestrationV2TurnItem | undefined;
  readonly files: ReadonlyArray<string>;
  readonly failed: boolean;
}

/** The sentence that stands for a group, and which kind of step it came from. */
export type WorkGroupHeadline<Step> =
  | { readonly kind: "edit"; readonly files: ReadonlyArray<string>; readonly created: boolean }
  | { readonly kind: "command"; readonly step: Step };

const itemTests = (item: OrchestrationV2TurnItem | undefined): TestOutcome | undefined =>
  item?.type === "command_execution" ? item.testOutcome : undefined;

const isDescribed = (step: OutcomeStep): boolean =>
  step.item?.type === "command_execution" && Boolean(step.item.description?.trim());

function totalDiff(steps: ReadonlyArray<OutcomeStep>): WorkOutcome["diff"] {
  let additions = 0;
  let deletions = 0;
  for (const { item } of steps) {
    if (item?.type !== "file_change") continue;
    additions += item.additions ?? 0;
    deletions += item.deletions ?? 0;
  }
  return additions + deletions > 0 ? { additions, deletions } : undefined;
}

export function stepOutcome(item: OrchestrationV2TurnItem | undefined): WorkOutcome | undefined {
  if (item === undefined || item.status === "running") return undefined;
  const tests = itemTests(item);
  const diff = totalDiff([{ item, files: [], failed: false }]);
  return tests || diff ? { ...(diff ? { diff } : {}), ...(tests ? { tests } : {}) } : undefined;
}

/**
 * What a group came to: a failure it ended on, else the files it changed, else its test run, else
 * the last command its agent described. Null when the steps say nothing beyond their number.
 */
export function workGroupOutcome<Step extends OutcomeStep>(input: {
  readonly edits: ReadonlyArray<Step>;
  readonly commands: ReadonlyArray<Step>;
  readonly stepCount: number;
  readonly last: Step | undefined;
}): { readonly headline: WorkGroupHeadline<Step>; readonly outcome: WorkOutcome } | null {
  const edits = input.edits.filter((step) => !step.failed && step.files.length > 0);
  // Each run replaces the verdict of the one before it.
  const testRuns = input.commands.filter((step) => itemTests(step.item) !== undefined);
  const testRun = testRuns.at(-1);
  const failure =
    input.last?.failed && isDescribed(input.last) && input.last !== testRun
      ? input.last
      : undefined;
  const command =
    failure ??
    (edits.length > 0
      ? undefined
      : ((testRun && isDescribed(testRun) ? testRun : undefined) ??
        input.commands.findLast(isDescribed)));
  if (command === undefined && edits.length === 0) return null;

  const covered = new Set<Step>(testRuns);
  if (command) covered.add(command);
  else for (const step of edits) covered.add(step);
  const more = input.stepCount - covered.size;
  const diff = totalDiff(edits);
  const tests = itemTests(testRun?.item);
  return {
    headline: command
      ? { kind: "command", step: command }
      : {
          kind: "edit",
          files: [...new Set(edits.flatMap((step) => step.files))],
          created: edits.every(
            ({ item }) => item?.type === "file_change" && item.operation === "create",
          ),
        },
    outcome: {
      ...(diff ? { diff } : {}),
      ...(tests ? { tests } : {}),
      ...(more > 0 ? { more } : {}),
    },
  };
}

export function testOutcomeLabel(tests: TestOutcome, resolve: M = mSource): string {
  return resolve(
    tests.failed > 0
      ? msg`${plural(
          { count: tests.failed },
          {
            one: part`${{ count: tests.failed }} test failed`,
            other: part`${{ count: tests.failed }} tests failed`,
          },
        )}`
      : msg`${plural(
          { count: tests.passed },
          {
            one: part`${{ count: tests.passed }} test passed`,
            other: part`${{ count: tests.passed }} tests passed`,
          },
        )}`,
  );
}

export function moreStepsLabel(count: number, resolve: M = mSource): string {
  return resolve(
    msg`${plural(
      { count },
      { one: part`${{ count }} more step`, other: part`${{ count }} more steps` },
    )}`,
  );
}

/** The outcome as text, for a client or a screen reader that shows one plain line. */
export function workOutcomeText(outcome: WorkOutcome, resolve: M = mSource): string {
  return [
    outcome.diff ? `+${outcome.diff.additions} −${outcome.diff.deletions}` : null,
    outcome.tests ? testOutcomeLabel(outcome.tests, resolve) : null,
    outcome.more ? moreStepsLabel(outcome.more, resolve) : null,
  ]
    .filter((part) => part !== null)
    .join(" · ");
}
