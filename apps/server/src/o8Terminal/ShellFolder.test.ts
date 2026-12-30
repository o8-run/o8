import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as HostProcess from "@oper8/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as NodePty from "node-pty";

import * as TerminalManager from "../terminal/Manager.ts";
import * as ShellFolder from "./ShellFolder.ts";

const session = { threadId: "thread", terminalId: "terminal" };

/** A real shell in a real terminal, asked where it stands after each line it runs. */
const makeShell = Effect.fnUntraced(function* (cwd: string) {
  const pty = yield* Effect.acquireRelease(
    Effect.sync(() =>
      NodePty.spawn("/bin/sh", [], { cwd, env: { PS1: "", PATH: "/usr/bin:/bin" } }),
    ),
    (process) => Effect.sync(() => process.kill()),
  );
  const run = (line: string) =>
    Effect.callback<void>((resume) => {
      let seen = "";
      const listener = pty.onData((data) => {
        seen += data;
        // The echoed line spells the sum; only its output holds the answer.
        if (!seen.includes("ready-42")) return;
        listener.dispose();
        resume(Effect.void);
      });
      pty.write(`${line}\n`);
    });
  const terminals = {
    listMetadata: Effect.succeed([{ ...session, cwd, status: "running", pid: pty.pid }]),
  } as unknown as TerminalManager.TerminalManager["Service"];
  const locate = Effect.gen(function* () {
    const service = yield* ShellFolder.ShellFolder;
    return (yield* service.locate(session)).cwd;
  }).pipe(
    Effect.provide(
      ShellFolder.layer.pipe(
        Layer.provide(Layer.succeed(TerminalManager.TerminalManager, terminals)),
      ),
    ),
  );
  return { run, locate };
});

it.layer(NodeServices.layer)("ShellFolder", (it) => {
  it.effect("follows the shell and what runs in it", () =>
    Effect.scoped(
      Effect.gen(function* () {
        if ((yield* HostProcess.Platform) === "win32") return;
        const fileSystem = yield* FileSystem.FileSystem;
        const real = yield* fileSystem.makeTempDirectoryScoped({ prefix: "o8-shell-folder-" });
        yield* fileSystem.makeDirectory(`${real}/project/é dir/deep`, { recursive: true });
        const project = `${real}/link`;
        yield* fileSystem.symlink(`${real}/project`, project);
        const shell = yield* makeShell(project);

        yield* shell.run("echo ready-$((6*7))");
        assert.strictEqual(yield* shell.locate, project);

        yield* shell.run("cd *dir; echo ready-$((6*7))");
        assert.strictEqual(yield* shell.locate, `${project}/é dir`);

        // A second shell in front has its own folder.
        yield* shell.run(`/bin/sh -c 'cd deep; echo ready-$((6*7)); exec sleep 30'`);
        assert.strictEqual(yield* shell.locate, `${project}/é dir/deep`);
      }),
    ),
  );
});

it("does not guess for a shell that stands somewhere else", () => {
  const shell = { pid: 1, command: "zsh", cwd: "/work" };
  const folder = (command: string) =>
    ShellFolder.standingFolder([shell, { pid: 2, command, cwd: "/work/app" }], 1);
  assert.strictEqual(folder("vim"), "/work/app");
  assert.strictEqual(folder("ssh"), null);
  assert.strictEqual(folder("tmux: client"), null);
  assert.strictEqual(ShellFolder.standingFolder([shell], 1), "/work");
  assert.strictEqual(ShellFolder.standingFolder([], 1), null);
});
