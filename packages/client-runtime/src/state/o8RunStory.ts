import { O8_RUN_STORY_WS_METHODS, type O8RunStory } from "@oper8/contracts/o8RunStory";
import type * as Atom from "effect/reactivity/Atom";
import { type M, mSource, msg, part, plural } from "gt-i18n";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { testOutcomeLabel } from "../work-log/o8WorkOutcome.ts";
import type { EnvironmentThreadShell } from "./models.ts";
import { createEnvironmentRpcQueryAtomFamily } from "./runtime.ts";
import type { ThreadListStatus } from "./threadStatus.ts";

/** What one finished run changed and how its tests went. */
export function createO8RunStoryAtoms<R, E>(runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>) {
  return {
    read: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:o8-run-story:read",
      tag: O8_RUN_STORY_WS_METHODS.read,
      staleTimeMs: 60_000,
    }),
  };
}

export interface ThreadNotice {
  /** How it went, in a few words. */
  readonly title: string;
  /** What went wrong, when the provider said it in one short line. */
  readonly reason: string | null;
  readonly changes: O8RunStory["changes"];
  readonly picture: NoticePicture;
  readonly action: "open" | "review" | "answer";
}

const LONGEST_REASON = 100;

/** The words and the drawing of a notice about a chat, from facts the app already has. */
export function threadNotice(
  thread: Pick<EnvironmentThreadShell, "latestRun" | "runtime" | "source">,
  status: ThreadListStatus,
  finished: boolean,
  story: O8RunStory | null,
  m: M = mSource,
): ThreadNotice {
  if (finished) {
    const changes = story?.changes ?? null;
    return {
      title: finishedTitle(thread, story, m),
      reason: null,
      changes,
      picture: changes ? changePicture(changes) : DONE,
      action: changes ? "review" : "open",
    };
  }
  const plain = { reason: null, changes: null };
  switch (status) {
    case "failed": {
      const reason = thread.runtime?.lastError?.trim().split("\n", 1)[0]?.trim() ?? "";
      return {
        ...plain,
        title: m(msg`Stopped on an error`),
        reason: reason && reason.length <= LONGEST_REASON && !/^[[{<]/.test(reason) ? reason : null,
        picture: FAILED,
        action: "open",
      };
    }
    case "limited":
      return { ...plain, title: m(msg`Usage limit reached`), picture: WAITING, action: "open" };
    case "approval":
      return {
        ...plain,
        title: approvalTitle(thread.source.pendingRuntimeRequest?.kind, m),
        picture: WAITING,
        action: "answer",
      };
    case "input":
      return {
        ...plain,
        title: m(msg`Has a question for you`),
        picture: WAITING,
        action: "answer",
      };
    case "request":
      return {
        ...plain,
        title: m(msg`A guest sent a message`),
        picture: WAITING,
        action: "answer",
      };
    case "action":
      return { ...plain, title: m(msg`Needs you to do a step`), picture: WAITING, action: "open" };
    default:
      return {
        ...plain,
        title: m(msg`Finished, but some steps were blocked`),
        picture: WAITING,
        action: "open",
      };
  }
}

function finishedTitle(
  { latestRun }: Pick<EnvironmentThreadShell, "latestRun">,
  story: O8RunStory | null,
  m: M,
): string {
  if (story?.tests) {
    return m(msg`Finished, ${{ tests: testOutcomeLabel(story.tests, m) }}`);
  }
  const minutes = Math.round(
    (Date.parse(latestRun?.completedAt ?? "") - Date.parse(latestRun?.startedAt ?? "")) / 60_000,
  );
  if (!(minutes >= 1)) return m(msg`Finished`);
  if (minutes < 60) return m(msg`Finished in ${{ minutes }} min`);
  return m(
    msg`Finished in ${{ hours: Math.floor(minutes / 60) }} h ${{ minutes: minutes % 60 }} min`,
  );
}

function approvalTitle(kind: string | undefined, m: M): string {
  switch (kind) {
    case "command":
      return m(msg`Wants to run a command`);
    case "file-change":
      return m(msg`Wants to change files`);
    case "file-read":
      return m(msg`Wants to read a file`);
    default:
      return m(msg`Needs your OK`);
  }
}

/** The size of a change as one plain line, where no colour can carry it. */
export function changeText(changes: NonNullable<O8RunStory["changes"]>, m: M = mSource): string {
  const { files, additions, deletions } = changes;
  return `+${additions} −${deletions}, ${m(
    msg`${plural(
      { count: files },
      { one: part`${{ count: files }} file`, other: part`${{ count: files }} files` },
    )}`,
  )}`;
}

export type NoticeMark = "added" | "removed" | "bad" | "good" | "waiting" | null;
/** Nine columns of three small squares, column by column. */
export type NoticePicture = ReadonlyArray<NoticeMark>;
export const PICTURE_ROWS = 3;
const SQUARES = 27;

/** One line fills two squares, a hundred about half, and ten thousand all of them. */
export function changePicture({
  additions,
  deletions,
}: Pick<NonNullable<O8RunStory["changes"]>, "additions" | "deletions">): NoticePicture {
  const lines = additions + deletions;
  const filled = Math.min(Math.round(Math.log2(lines + 1) * 2), SQUARES);
  // Both colours show when both happened, however lopsided.
  const removed =
    lines === 0
      ? 0
      : Math.min(
          Math.max(Math.round((filled * deletions) / lines), deletions > 0 ? 1 : 0),
          filled - (additions > 0 ? 1 : 0),
        );
  return Array.from({ length: SQUARES }, (_, index) =>
    index < filled - removed ? "added" : index < filled ? "removed" : null,
  );
}

const drawing = (mark: NoticeMark, rows: readonly [string, string, string]): NoticePicture =>
  Array.from({ length: SQUARES }, (_, index) =>
    rows[index % PICTURE_ROWS]?.[Math.floor(index / PICTURE_ROWS)] === "#" ? mark : null,
  );
const DONE = drawing("good", ["     #   ", "  # #    ", "   #     "]);
const FAILED = drawing("bad", ["   # #   ", "    #    ", "   # #   "]);
const WAITING = drawing("waiting", ["         ", "  # # #  ", "         "]);
