/**
 * Checkouts of a project made for one job and thrown away after it, with whatever still runs in
 * them. The owner's own checkout and their hooks stay out of it.
 */
import * as HostProcess from "@oper8/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import * as ProcessRunner from "../processRunner.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";

const GIT_TIMEOUT_MS = 5 * 60_000;

/** Hooks belong to the owner's own work, and a remembered conflict must still count as one. */
export const QUIET_GIT = [
  ["core.hooksPath", "/dev/null"],
  ["commit.gpgSign", "false"],
  ["rerere.enabled", "false"],
  ["user.name", "oper8"],
  ["user.email", "oper8@localhost"],
].flatMap(([name, value]) => ["-c", `${name}=${value}`]);

/** Every process of this user as a line `p<pid>` and a line `n<folder it runs in>`. */
const LIST_PROCESS_FOLDERS = `if [ -d /proc/self ]; then
  for p in /proc/[0-9]*; do d=$(readlink "$p/cwd" 2>/dev/null) && printf 'p%s\\nn%s\\n' "\${p#/proc/}" "$d"; done
else
  PATH="$PATH:/usr/sbin" lsof -w -a -u "$(id -u)" -d cwd -F pn
fi
exit 0`;

/** Each job has a folder of its own in `parent`, and its checkouts are folders in that one. */
export const makeThrowawayCheckouts = Effect.fn("O8Checkouts.make")(function* (parent: string) {
  const git = yield* GitVcsDriver.GitVcsDriver;
  const runner = yield* ProcessRunner.ProcessRunner;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const isWindows = yield* HostProcess.isWindows;
  // Read before any job starts, so a sweep never takes a running one.
  const leftOver = yield* fs
    .readDirectory(parent)
    .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));

  const runGit = (cwd: string, args: ReadonlyArray<string>, allowNonZeroExit = false) =>
    git.execute({
      operation: "o8Checkouts",
      cwd,
      args,
      allowNonZeroExit,
      timeoutMs: GIT_TIMEOUT_MS,
    });

  /**
   * Stops what still runs in `folder`: a server that left its command's process group, or one from
   * before a restart. Nothing else has a reason to run in a throwaway checkout.
   */
  const stopProcessesIn = Effect.fn("O8Checkouts.stopProcessesIn")(function* (given: string) {
    if (isWindows) return;
    // Processes report where they run without symbolic links.
    const folder = yield* fs.realPath(given);
    for (const signal of ["SIGTERM", "SIGKILL"] as const) {
      const { stdout } = yield* runner.run({
        command: "/bin/sh",
        args: ["-c", LIST_PROCESS_FOLDERS],
      });
      const running = [...stdout.matchAll(/^p(\d+)\n(?:f.*\n)?n(.*)$/gm)].filter(
        ([, , where]) => where === folder || where!.startsWith(`${folder}/`),
      );
      if (running.length === 0) return;
      for (const [, pid] of running)
        yield* Effect.sync(() => {
          try {
            process.kill(Number(pid), signal);
          } catch {
            // It ended by itself.
          }
        });
      yield* Effect.sleep("1 second");
    }
  });

  /** Leaves nothing of `folder`: not its processes, not its checkout, not Git's record of it. */
  const clear = Effect.fn("O8Checkouts.clear")(
    function* (folder: string) {
      yield* stopProcessesIn(folder).pipe(Effect.ignore({ log: true }));
      for (const name of yield* fs.readDirectory(folder)) {
        const checkout = path.join(folder, name);
        if (!(yield* fs.exists(path.join(checkout, ".git")))) continue;
        const repository = yield* runGit(checkout, [
          "rev-parse",
          "--path-format=absolute",
          "--git-common-dir",
        ]).pipe(Effect.map(({ stdout }) => stdout.trim()));
        yield* git
          .removeWorktree({ cwd: repository, path: checkout, force: true })
          .pipe(
            Effect.catch(() =>
              fs
                .remove(checkout, { recursive: true, force: true })
                .pipe(Effect.andThen(git.pruneWorktrees({ cwd: repository, path: checkout }))),
            ),
          );
      }
    },
    Effect.ignore({ log: true }),
    (effect, folder) =>
      effect.pipe(
        Effect.andThen(fs.remove(folder, { recursive: true, force: true })),
        Effect.ignore({ log: true }),
      ),
  );

  const fetchCommit = Effect.fn("O8Checkouts.fetchCommit")(function* (
    workspaceRoot: string,
    sha: string,
  ) {
    const known = yield* runGit(workspaceRoot, ["cat-file", "-e", `${sha}^{commit}`], true);
    if (known.exitCode !== 0)
      yield* runGit(workspaceRoot, ["fetch", "--quiet", "--no-tags", "origin", sha]);
  });

  const add = Effect.fn("O8Checkouts.add")(function* (input: {
    readonly workspaceRoot: string;
    readonly checkout: string;
    readonly sha: string;
  }) {
    yield* fetchCommit(input.workspaceRoot, input.sha);
    const args = ["worktree", "add", "--detach", "--quiet", input.checkout, input.sha];
    yield* runGit(input.workspaceRoot, [...QUIET_GIT, ...args]);
  });

  return { add, clear, fetchCommit, leftOver, runGit };
});
