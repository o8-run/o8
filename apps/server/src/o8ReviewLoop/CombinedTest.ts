/**
 * Runs a project's own test command on a pull request mixed with the newest state of the branch it
 * goes into, in a checkout that is thrown away after. Two changes that each pass alone can still
 * break each other.
 *
 * The idea comes from o8 Classic's integration queue: https://github.com/o8-run/o8/pull/6192
 */
import type { ProjectId } from "@oper8/contracts/baseSchemas";
import type { O8ReviewTest } from "@oper8/contracts/o8ReviewLoop";
import * as HostProcess from "@oper8/shared/HostProcess";
import {
  projectScriptRuntimeEnv,
  resolveProjectScripts,
  setupProjectScript,
} from "@oper8/shared/projectScripts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as ServerConfig from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ServerSettings from "../serverSettings.ts";
import { shouldExcludeTerminalEnvKey } from "../terminal/Manager.ts";
import { unsetInheritedRepositoryEnv } from "../vcs/VcsProcess.ts";
import { describe, usefulEnd } from "./reviewLoopRules.ts";
import { makeThrowawayCheckouts, QUIET_GIT } from "./throwawayCheckouts.ts";

/** Setting up the checkout and testing it, together. */
const TIME_LIMIT = "30 minutes";
const KEPT_OUTPUT_CHARS = 64_000;

interface TestInput {
  readonly projectId: ProjectId;
  readonly workspaceRoot: string;
  readonly baseSha: string;
  readonly headSha: string;
  readonly command: string;
}

interface Outcome {
  readonly outcome: NonNullable<O8ReviewTest["outcome"]>;
  readonly output?: string;
}

class CombinedTestError extends Schema.TaggedError<CombinedTestError>()("CombinedTestError", {
  reason: Schema.String,
}) {
  override get message(): string {
    return this.reason;
  }
}

export class CombinedTest extends Context.Service<
  CombinedTest,
  {
    /** Interrupting it stops the command and removes the checkout. */
    readonly run: (input: TestInput) => Effect.Effect<Outcome>;
    /** Clears what tests left behind when the app stopped in the middle of them. */
    readonly sweep: Effect.Effect<void>;
  }
>()("oper8/o8ReviewLoop/CombinedTest") {}

const make = Effect.gen(function* () {
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const runner = yield* ProcessRunner.ProcessRunner;
  const projects = yield* ProjectService.ProjectService;
  const settings = yield* ServerSettings.ServerSettingsService;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const isWindows = yield* HostProcess.isWindows;
  const platform = yield* HostProcess.Platform;
  const environment = yield* HostProcess.Environment;
  const parent = path.join(stateDir, "o8-merge-tests");
  const { add, clear, fetchCommit, leftOver, runGit } = yield* makeThrowawayCheckouts(parent);

  const setupCommand = Effect.fn("O8CombinedTest.setupCommand")(function* (projectId: ProjectId) {
    const project = yield* projects.getById(projectId);
    if (Option.isNone(project)) return null;
    const scripts = resolveProjectScripts(yield* settings.getSettings, project.value);
    return setupProjectScript(scripts)?.command ?? null;
  });

  /** Mixes the two commits in `checkout`; the files that conflict, or none. */
  const mix = Effect.fn("O8CombinedTest.mix")(function* (input: TestInput, checkout: string) {
    const { workspaceRoot, baseSha, headSha } = input;
    yield* add({ workspaceRoot, checkout, sha: baseSha });
    yield* fetchCommit(workspaceRoot, headSha);
    const merged = yield* runGit(checkout, [...QUIET_GIT, "merge", "--no-edit", headSha], true);
    if (merged.exitCode === 0) {
      if (yield* fs.exists(path.join(checkout, ".gitmodules")))
        yield* runGit(checkout, ["submodule", "update", "--init", "--recursive"]);
      return [];
    }
    const unmerged = yield* runGit(checkout, ["diff", "--name-only", "--diff-filter=U", "-z"]);
    const files = unmerged.stdout.split("\0").filter(Boolean);
    return files.length > 0
      ? files
      : yield* new CombinedTestError({ reason: merged.stderr.trim() || merged.stdout.trim() });
  });

  const run = Effect.fn("O8CombinedTest.run")(
    function* (input: TestInput) {
      const { workspaceRoot } = input;
      yield* fs.makeDirectory(parent, { recursive: true });
      const folder = yield* Effect.acquireRelease(
        fs.makeTempDirectory({ directory: parent, prefix: "test-" }),
        clear,
      );
      let printed = "";
      const steps = Effect.gen(function* () {
        const checkout = path.join(folder, path.basename(workspaceRoot));
        const conflicts = yield* mix(input, checkout);
        if (conflicts.length > 0)
          return { outcome: "conflict", output: usefulEnd(conflicts.join("\n")) } as const;
        // The project may be a folder inside its repository.
        const prefix = yield* runGit(workspaceRoot, ["rev-parse", "--show-prefix"]);
        const cwd = path.join(checkout, prefix.stdout.trim());
        const left = Object.keys(environment).filter(shouldExcludeTerminalEnvKey);
        const env = {
          ...unsetInheritedRepositoryEnv(environment, platform),
          ...Object.fromEntries(left.map((key) => [key, undefined])),
          // Keeps test tools from watching for changes, and installers from asking.
          CI: "true",
          ...projectScriptRuntimeEnv({ project: { cwd: workspaceRoot }, worktreePath: cwd }),
        };
        const setup = yield* setupCommand(input.projectId);
        for (const command of setup === null ? [input.command] : [setup, input.command]) {
          printed = "";
          const decoder = new TextDecoder();
          const { code } = yield* runner.run({
            command: isWindows ? "cmd.exe" : "/bin/sh",
            args: [isWindows ? `(${command}) 2>&1` : `exec 2>&1\n${command}`],
            shell: true,
            cwd,
            env,
            stdin: "",
            timeout: "1 day",
            maxOutputBytes: 1_024,
            outputMode: "truncate",
            onStdoutChunk: (chunk) => {
              printed = (printed + decoder.decode(chunk, { stream: true })).slice(
                -KEPT_OUTPUT_CHARS,
              );
            },
          });
          // The shell found no such command, which says nothing about the change.
          if (code === 126 || code === 127)
            return { outcome: "could-not-run", output: usefulEnd(printed) } as const;
          if (code !== 0) return { outcome: "failed", output: usefulEnd(printed) } as const;
        }
        return { outcome: "passed" } as const;
      });
      const ended = yield* steps.pipe(Effect.timeoutOption(TIME_LIMIT));
      return Option.getOrElse(
        ended,
        () => ({ outcome: "timed-out", output: usefulEnd(printed) }) as const,
      );
    },
    Effect.scoped,
    Effect.catch((cause) =>
      Effect.logWarning("oper8 combined test could not run", { cause }).pipe(
        Effect.as({ outcome: "could-not-run", output: usefulEnd(describe(cause)) } as const),
      ),
    ),
  );

  return CombinedTest.of({
    run,
    sweep: Effect.forEach(leftOver, (name) => clear(path.join(parent, name)), { discard: true }),
  });
});

export const layer = Layer.effect(CombinedTest, make).pipe(Layer.provide(ProcessRunner.layer));
