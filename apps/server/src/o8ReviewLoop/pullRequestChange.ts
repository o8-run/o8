/** What a pull request changes against the branch it goes into, as the project's own Git sees it. */
import * as Effect from "effect/Effect";

import type * as GitVcsDriver from "../vcs/GitVcsDriver.ts";

/** Compares the pull request with its branch, or null when the two cannot be compared here. */
export const readChange = Effect.fn("O8ReviewLoop.readChange")(function* (input: {
  readonly git: GitVcsDriver.GitVcsDriver["Service"];
  readonly cwd: string;
  readonly baseBranch: string;
  readonly headSha: string;
}) {
  const { baseBranch, headSha } = input;
  /** What Git prints, or null when it fails; `none` is the exit code that means it found nothing. */
  const read = (args: ReadonlyArray<string>, none = 0) =>
    input.git
      .execute({
        operation: "o8ReviewLoop.readChange",
        cwd: input.cwd,
        args,
        allowNonZeroExit: true,
        timeoutMs: 60_000,
      })
      .pipe(
        Effect.map(({ exitCode, stdout }) => (exitCode === 0 || exitCode === none ? stdout : null)),
      );
  const remoteBase = `refs/remotes/origin/${baseBranch}`;
  // Without the network, what is already here still answers for a commit pushed from this machine.
  yield* read([
    "fetch",
    "--quiet",
    "--no-tags",
    "origin",
    `+refs/heads/${baseBranch}:${remoteBase}`,
    headSha,
  ]);
  const base =
    (yield* read(["merge-base", remoteBase, headSha])) ??
    (yield* read(["merge-base", `refs/heads/${baseBranch}`, headSha]));
  return base === null ? null : { read, from: base.trim(), headSha };
});

export type PullRequestChange = NonNullable<Effect.Success<ReturnType<typeof readChange>>>;
