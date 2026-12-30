/* oxlint-disable oper8/no-mock-soup-in-tests -- the project and its settings are the only fakes */
// oxlint-disable-next-line effecttsgo/node-builtin-import -- a process no Effect scope stops, as after a crash
import * as NodeChildProcess from "node:child_process";

import { ProjectId } from "@oper8/contracts/baseSchemas";
import type { O8ReviewBreak } from "@oper8/contracts/o8ReviewLoop";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../config.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as CombinedTest from "./CombinedTest.ts";

const projectId = ProjectId.make("project-1");

/** A project whose branch `change` leaves `main` at its first commit, and its merge-test folder. */
const withProject = <A, E>(
  body: (project: {
    readonly run: (
      command: string,
      options?: { readonly head?: string; readonly breaks?: ReadonlyArray<O8ReviewBreak> },
    ) => Effect.Effect<{
      readonly outcome: string;
      readonly output?: string;
      readonly breaks?: ReadonlyArray<{ readonly what: string; readonly noticed: boolean | null }>;
    }>;
    readonly restart: Effect.Effect<void>;
    /** Leaves what a crash in the middle of a test leaves; the id of a process still in it. */
    readonly crashed: Effect.Effect<string>;
    /** Waits for the one line a command writes to `$OPER8_PROJECT_ROOT/../reports`. */
    readonly reports: Effect.Effect<string>;
    readonly leftBehind: Effect.Effect<ReadonlyArray<string>>;
  }) => Effect.Effect<A, E>,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const git = yield* GitVcsDriver.GitVcsDriver;
    const config = yield* ServerConfig.ServerConfig;
    const platform = yield* Effect.context<NodeServices.NodeServices>();
    const root = yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ prefix: "o8-mix-" }));
    const workspaceRoot = path.join(root, "work");
    const reports = path.join(root, "reports");
    NodeChildProcess.execFileSync("mkfifo", [reports]);
    const tests = path.join(config.stateDir, "o8-merge-tests");
    const run = (...args: ReadonlyArray<string>) =>
      git.execute({
        operation: "test",
        cwd: workspaceRoot,
        args: ["-c", "user.name=t", "-c", "user.email=t@t", ...args],
      });
    const commit = (file: string, text: string) =>
      fs
        .writeFileString(path.join(workspaceRoot, file), text)
        .pipe(Effect.andThen(run("add", "-A")), Effect.andThen(run("commit", "-qm", file)));
    yield* fs.makeDirectory(workspaceRoot);
    yield* run("init", "-q", "-b", "main");
    yield* commit("shared.txt", "one\n");
    yield* run("checkout", "-qb", "change");
    yield* commit("change.txt", "change\n");
    yield* run("checkout", "-qb", "clash");
    yield* commit("shared.txt", "theirs\n");
    yield* run("checkout", "-q", "main");
    yield* commit("shared.txt", "ours\n");
    const shaOf = (ref: string) =>
      run("rev-parse", ref).pipe(Effect.map(({ stdout }) => stdout.trim()));

    const layer = Layer.fresh(CombinedTest.layer).pipe(
      Layer.provide(
        Layer.mergeAll(
          Layer.succeedContext(platform),
          Layer.succeed(ServerConfig.ServerConfig, config),
          Layer.succeed(GitVcsDriver.GitVcsDriver, git),
          ServerSettings.layerTest(),
          Layer.mock(ProjectService.ProjectService)({
            getById: () =>
              Effect.succeedSome({
                id: projectId,
                workspaceRoot,
                scripts: [
                  {
                    id: "setup",
                    name: "Setup",
                    command: "echo ready > dependencies.txt",
                    icon: "configure",
                    runOnWorktreeCreate: true,
                  },
                ],
              } as never),
          }),
        ),
      ),
    );
    return yield* body({
      run: (command, { head = "change", breaks = [] } = {}) =>
        Effect.gen(function* () {
          const combined = yield* CombinedTest.CombinedTest;
          const [baseSha, headSha] = yield* Effect.all([shaOf("main"), shaOf(head)]);
          return yield* combined.run({
            projectId,
            workspaceRoot,
            baseSha,
            headSha,
            command,
            breaks,
          });
        }).pipe(Effect.provide(layer), Effect.orDie),
      restart: CombinedTest.CombinedTest.use(({ sweep }) => sweep).pipe(
        Effect.provide(layer),
        Effect.orDie,
      ),
      crashed: Effect.gen(function* () {
        const checkout = path.join(tests, "test-old", "work");
        yield* run("worktree", "add", "--quiet", "--detach", checkout, "main");
        const server = NodeChildProcess.spawn("sleep", ["300"], {
          cwd: checkout,
          detached: true,
          stdio: "ignore",
        });
        server.unref();
        return `${server.pid}`;
      }).pipe(Effect.orDie),
      reports: fs.readFileString(reports).pipe(
        Effect.map((text) => text.trim()),
        Effect.orDie,
      ),
      leftBehind: Effect.gen(function* () {
        const folders = yield* fs.readDirectory(tests).pipe(Effect.orElseSucceed(() => []));
        const { stdout } = yield* run("worktree", "list", "--porcelain");
        const others = stdout.split("\n").filter((line) => line.startsWith("worktree "));
        return [...folders, ...others.slice(1)];
      }).pipe(Effect.orDie),
    });
  }).pipe(
    Effect.scoped,
    Effect.provide(
      GitVcsDriver.layer.pipe(
        Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "o8-mix-state-" })),
        Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
      ),
    ),
  );

/** Whether a process this test started still runs; signal 0 only asks. */
const isRunning = (pid: string) => {
  try {
    process.kill(Number(pid), 0);
    return true;
  } catch {
    return false;
  }
};

/** A process that left its command's group, the way a server started by a test does. */
const SERVER = `set -m; sleep 300 >/dev/null 2>&1 & echo $! > "$OPER8_PROJECT_ROOT/../reports"`;

describe("CombinedTest", () => {
  it.live("runs the command where both sides meet, after the project's setup", () =>
    withProject(({ run, leftBehind }) =>
      Effect.gen(function* () {
        const both = "grep -q ours shared.txt && cat change.txt dependencies.txt";
        expect(yield* run(both)).toEqual({ outcome: "passed" });
        expect(yield* run(`${both}; echo it broke >&2; exit 3`)).toEqual({
          outcome: "failed",
          output: "change\nready\nit broke",
        });
        expect(yield* run("no-such-command-here")).toMatchObject({ outcome: "could-not-run" });
        expect(yield* run("true", { head: "clash" })).toEqual({
          outcome: "conflict",
          output: "shared.txt",
        });
        expect(yield* leftBehind).toEqual([]);
      }),
    ),
  );

  it.live("says which mistakes made on purpose the test noticed, and takes each back out", () =>
    withProject(({ run, leftBehind }) =>
      Effect.gen(function* () {
        const swap = (what: string, file: string, find: string, replace: string) => ({
          what,
          file,
          find,
          replace,
        });
        const tested = yield* run("grep -q change change.txt", {
          breaks: [
            swap("The change is gone", "change.txt", "change", "nothing"),
            swap("Our side is gone", "shared.txt", "ours", "theirs"),
            swap("Never there", "change.txt", "no such words", "x"),
            swap("Outside the copy", "../reports", "1", "2"),
          ],
        });
        expect(tested).toEqual({
          outcome: "passed",
          breaks: [
            { what: "The change is gone", noticed: true },
            { what: "Our side is gone", noticed: false },
            { what: "Never there", noticed: null },
            { what: "Outside the copy", noticed: null },
          ],
        });
        expect(yield* leftBehind).toEqual([]);
      }),
    ),
  );

  it.live("stops what a test started, when it ends and when it is no longer wanted", () =>
    withProject(({ run, reports, leftBehind }) =>
      Effect.gen(function* () {
        const [ended, server] = yield* Effect.all([run(SERVER), reports], { concurrency: 2 });
        expect(ended).toEqual({ outcome: "passed" });
        expect(isRunning(server)).toBe(false);

        const running = yield* Effect.forkChild(run(`${SERVER}; wait`));
        const second = yield* reports;
        expect(isRunning(second)).toBe(true);
        yield* Fiber.interrupt(running);
        expect(isRunning(second)).toBe(false);
        expect(yield* leftBehind).toEqual([]);
      }),
    ),
  );

  it.effect("gives up on a test that never ends", () =>
    withProject(({ run, reports, leftBehind }) =>
      Effect.gen(function* () {
        const running = yield* Effect.forkChild(
          run(`echo $$ > "$OPER8_PROJECT_ROOT/../reports"; sleep 300; true`),
        );
        const command = yield* reports;
        yield* TestClock.adjust("30 minutes");
        expect(yield* Fiber.join(running)).toMatchObject({ outcome: "timed-out" });
        expect(isRunning(command)).toBe(false);
        expect(yield* leftBehind).toEqual([]);
      }),
    ),
  );

  it.live("clears what a crash left behind", () =>
    withProject(({ crashed, restart, leftBehind }) =>
      Effect.gen(function* () {
        const server = yield* crashed;
        expect(yield* leftBehind).toHaveLength(2);
        yield* restart;
        expect(isRunning(server)).toBe(false);
        expect(yield* leftBehind).toEqual([]);
      }),
    ),
  );
});
