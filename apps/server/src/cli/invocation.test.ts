import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as HostProcess from "@oper8/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import packageJson from "../../package.json" with { type: "json" };
import { posixLauncherScript } from "../cloud/pinnedRuntime.ts";
import { resolveRootCliCommand, resolveServerInstallation } from "./invocation.ts";

it.layer(NodeServices.layer)("root CLI commands", (it) => {
  const rootCommand = (input: {
    readonly node: string;
    readonly entry: string;
    readonly path?: string;
    readonly env?: Record<string, string>;
    readonly executable?: boolean;
    readonly args?: ReadonlyArray<string>;
  }) =>
    resolveRootCliCommand("browser setup", input.args).pipe(
      Effect.provideService(HostProcess.ExecutablePath, input.node),
      Effect.provideService(HostProcess.Arguments, [input.node, input.entry]),
      Effect.provideService(HostProcess.IsExecutable, input.executable ?? false),
      Effect.provideService(HostProcess.Platform, "linux"),
      Effect.provideService(HostProcess.Environment, { PATH: input.path ?? "", ...input.env }),
    );

  const pathWithOper8 = Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const bin = yield* fs.makeTempDirectoryScoped();
    yield* fs.writeFileString(path.join(bin, "oper8"), "#!/bin/sh\n", { mode: 0o755 });
    return bin;
  });

  it.effect("keeps a user-installed Node reachable when the command runs under sudo", () =>
    Effect.gen(function* () {
      const npx = "/home/tess/.npm/_npx/abc/node_modules/oper8/dist/bin.mjs";
      expect(yield* rootCommand({ node: "/usr/bin/node", entry: npx })).toBe(
        "sudo npx oper8 browser setup",
      );
      expect(
        yield* rootCommand({ node: "/home/tess/.nvm/versions/node/v24/bin/node", entry: npx }),
      ).toBe('sudo env "PATH=$PATH" npx oper8 browser setup');
      expect(
        yield* rootCommand({
          node: "/home/tess/.local/node/bin/node",
          entry: "/home/tess/.local/lib/node_modules/oper8/dist/bin.mjs",
          path: yield* pathWithOper8,
        }),
      ).toBe('sudo env "PATH=$PATH" oper8 browser setup');
    }),
  );

  it.effect("names this install's launcher when oper8 is not on PATH", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped();
      const shim = path.join(home, ".local bin", "oper8");
      yield* fs.makeDirectory(path.dirname(shim), { recursive: true });
      yield* fs.writeFileString(shim, "#!/bin/sh\n", { mode: 0o755 });
      const desktop = {
        node: "/tmp/.mount_T3abc/oper8",
        entry: "/tmp/.mount_T3abc/resources/app.asar/apps/server/dist/bin.mjs",
        env: { OPER8_CLI_PATH: shim },
      };

      expect(yield* rootCommand(desktop)).toBe(`sudo '${shim}' browser setup`);

      // An unrelated `oper8` on PATH, such as an older npm global, is another install's CLI.
      expect(yield* rootCommand({ ...desktop, path: yield* pathWithOper8 })).toBe(
        `sudo '${shim}' browser setup`,
      );

      // The link the app installs onto PATH leads to its own launcher, so plain `oper8` is right.
      const linked = yield* fs.makeTempDirectoryScoped();
      yield* fs.symlink(shim, path.join(linked, "oper8"));
      expect(yield* rootCommand({ ...desktop, path: linked })).toBe(
        'sudo env "PATH=$PATH" oper8 browser setup',
      );

      expect(
        yield* rootCommand({
          node: "/opt/oper8/oper8",
          entry: "/opt/oper8/oper8",
          executable: true,
        }),
      ).toBe("sudo /opt/oper8/oper8 browser setup");

      // A standalone executable started directly (systemd, no launcher) is still this install.
      expect(
        yield* rootCommand({
          node: "/opt/oper8/oper8",
          entry: "/opt/oper8/oper8",
          executable: true,
          path: yield* pathWithOper8,
        }),
      ).toBe("sudo /opt/oper8/oper8 browser setup");

      // The POSIX install script execs the versioned runtime instead of symlinking it.
      const runtime = path.join(home, "data/runtime/versions/1.0.0/oper8");
      const otherRuntime = path.join(home, "data/runtime/versions/0.9.0/oper8");
      const runtimeAlias = path.join(home, ".oper8/runtime/versions/1.0.0/oper8");
      const installBin = path.join(home, "install-bin");
      yield* fs.makeDirectory(path.dirname(runtime), { recursive: true });
      yield* fs.makeDirectory(path.dirname(otherRuntime), { recursive: true });
      yield* fs.makeDirectory(installBin, { recursive: true });
      yield* fs.writeFileString(runtime, "", { mode: 0o755 });
      yield* fs.writeFileString(otherRuntime, "", { mode: 0o755 });
      yield* fs.symlink(path.join(home, "data"), path.join(home, ".oper8"));
      const installLauncher = path.join(installBin, "oper8");
      const installed = { node: runtime, entry: runtime, executable: true, path: installBin };
      yield* fs.writeFileString(installLauncher, posixLauncherScript(runtimeAlias), {
        mode: 0o755,
      });
      expect(yield* rootCommand(installed)).toBe('sudo env "PATH=$PATH" oper8 browser setup');
      const launcherAlias = path.join(home, "launcher-alias");
      yield* fs.makeDirectory(launcherAlias, { recursive: true });
      yield* fs.symlink(installLauncher, path.join(launcherAlias, "oper8"));
      expect(yield* rootCommand({ ...installed, path: launcherAlias })).toBe(
        'sudo env "PATH=$PATH" oper8 browser setup',
      );
      yield* fs.writeFileString(installLauncher, posixLauncherScript(otherRuntime), {
        mode: 0o755,
      });
      expect(yield* rootCommand(installed)).toBe(`sudo ${runtime} browser setup`);
      yield* fs.writeFileString(installLauncher, posixLauncherScript("./oper8"), { mode: 0o755 });
      expect(yield* rootCommand(installed)).toBe(`sudo ${runtime} browser setup`);

      // A global npm launcher runs the downloaded executable; PATH's `oper8` is that launcher.
      const prefix = path.join(home, "npm");
      const npmLauncher = path.join(prefix, "lib/node_modules/oper8/bin/oper8.mjs");
      yield* fs.makeDirectory(path.dirname(npmLauncher), { recursive: true });
      yield* fs.makeDirectory(path.join(prefix, "bin"));
      yield* fs.writeFileString(npmLauncher, "", { mode: 0o755 });
      yield* fs.writeFileString(
        path.join(prefix, "lib/node_modules/oper8/package.json"),
        `{"name":"oper8","version":"${packageJson.version}"}`,
      );
      yield* fs.symlink(npmLauncher, path.join(prefix, "bin/oper8"));
      expect(
        yield* rootCommand({
          node: "/home/tess/.oper8/runtime/versions/1.0.0/oper8",
          entry: "/home/tess/.oper8/runtime/versions/1.0.0/oper8",
          executable: true,
          path: path.join(prefix, "bin"),
          env: { OPER8_NPM_LAUNCHER_PATH: npmLauncher },
        }),
      ).toBe('sudo env "PATH=$PATH" oper8 browser setup');

      expect(
        yield* rootCommand({ ...desktop, env: { OPER8_CLI_PATH: path.join(home, "gone") } }),
      ).toBe('sudo env "PATH=$PATH" oper8 browser setup');
    }),
  );
});

it.layer(NodeServices.layer)("manual server installation ownership", (it) => {
  it.effect("recognizes runner caches for script packages and the npm launcher", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped();
      const executable = path.join(root, ".oper8/runtime/versions/1.0.0/oper8");
      yield* fs.makeDirectory(path.dirname(executable), { recursive: true });
      yield* fs.writeFileString(executable, "");
      for (const [relative, kind] of [
        ["npm/_npx/hash/node_modules/oper8/dist/bin.mjs", "npx"],
        ["npm/_npx/hash/node_modules/oper8/bin/oper8.mjs", "npx"],
        ["pnpm/dlx/hash/node_modules/oper8/dist/bin.mjs", "pnpm-dlx"],
        [".bun/install/cache/oper8/dist/bin.mjs", "bunx"],
      ] as const) {
        const entry = path.join(root, relative);
        yield* fs.makeDirectory(path.dirname(entry), { recursive: true });
        yield* fs.writeFileString(entry, "");
        yield* fs.writeFileString(
          path.join(path.dirname(entry), "../package.json"),
          `{"name":"oper8","version":"${packageJson.version}","bin":{"oper8":"./bin/oper8.mjs"}}`,
        );
        const launchedBy = entry.endsWith("oper8.mjs");
        const installation = yield* resolveServerInstallation.pipe(
          Effect.provideService(HostProcess.Arguments, [launchedBy ? executable : "node", entry]),
          Effect.provideService(HostProcess.ExecutablePath, executable),
          Effect.provideService(HostProcess.IsExecutable, launchedBy),
          Effect.provideService(
            HostProcess.Environment,
            launchedBy ? { OPER8_NPM_LAUNCHER_PATH: entry } : {},
          ),
        );
        expect(installation).toEqual({ kind });
      }
    }),
  );

  it.effect("requires the npm prefix's bin to point to the running package", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
      const prefix = path.join(root, "bunx-tools");
      const packageRoot = path.join(prefix, "lib/node_modules/oper8");
      const entry = path.join(packageRoot, "dist/bin.mjs");
      const globalBin = path.join(prefix, "bin/oper8");
      yield* fs.makeDirectory(path.dirname(entry), { recursive: true });
      yield* fs.makeDirectory(path.dirname(globalBin), { recursive: true });
      yield* fs.writeFileString(entry, "");
      yield* fs.writeFileString(
        path.join(packageRoot, "package.json"),
        '{"name":"oper8","version":"0.0.45","bin":{"oper8":"./dist/bin.mjs"}}',
      );
      const resolve = resolveServerInstallation.pipe(
        Effect.provideService(HostProcess.Arguments, ["node", entry]),
        Effect.provideService(HostProcess.IsExecutable, false),
        Effect.provideService(HostProcess.Platform, "linux"),
      );
      expect(yield* resolve).toBeNull();
      yield* fs.symlink(entry, globalBin);
      expect(yield* resolve).toEqual({ kind: "npm-global", prefix });
      yield* fs.remove(globalBin);
      yield* fs.writeFileString(globalBin, "an unrelated oper8 command");
      expect(yield* resolve).toBeNull();
      expect(yield* resolve.pipe(Effect.provideService(HostProcess.Platform, "win32"))).toBeNull();
    }),
  );

  it.effect("names the launcher that started a downloaded runtime", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
      // The install script's launcher names ~/.oper8, which here links to a home elsewhere.
      const executable = path.join(root, "data/oper8/runtime/versions/1.0.0/oper8");
      const launcher = path.join(root, "bin/oper8");
      const copy = path.join(root, "bin/oper8-copy");
      yield* fs.makeDirectory(path.dirname(executable), { recursive: true });
      yield* fs.makeDirectory(path.dirname(launcher), { recursive: true });
      yield* fs.writeFileString(executable, "", { mode: 0o755 });
      yield* fs.writeFileString(copy, "", { mode: 0o755 });
      yield* fs.symlink(path.join(root, "data/oper8"), path.join(root, ".oper8"));
      yield* fs.symlink(path.join(root, ".oper8/runtime/versions/1.0.0/oper8"), launcher);
      // Earlier PATH entries hold a directory and a non-executable file named oper8.
      yield* fs.makeDirectory(path.join(root, "shadow-dir/oper8"), { recursive: true });
      yield* fs.makeDirectory(path.join(root, "shadow-file"));
      yield* fs.writeFileString(path.join(root, "shadow-file/oper8"), "");
      const resolve = (invokedAs: string, PATH = "shadow-dir:shadow-file:bin") =>
        resolveServerInstallation.pipe(
          Effect.provideService(HostProcess.ExecutablePath, executable),
          Effect.provideService(HostProcess.IsExecutable, true),
          Effect.provideService(HostProcess.InvokedAs, invokedAs),
          Effect.provideService(HostProcess.WorkingDirectory, root),
          Effect.provideService(HostProcess.Environment, { PATH }),
          Effect.provideService(HostProcess.HomeDirectory, root),
          Effect.provideService(HostProcess.Platform, "linux"),
        );
      const baseDir = path.join(root, ".oper8");

      expect(yield* resolve("oper8")).toEqual({ kind: "t3-launcher", launcher, baseDir });
      expect(yield* resolve(launcher)).toEqual({ kind: "t3-launcher", launcher, baseDir });
      expect(yield* resolve(executable)).toBeNull();
      expect(yield* resolve(copy)).toBeNull();

      // The script launcher execs the runtime by absolute path, so argv0 names the runtime.
      yield* fs.remove(launcher);
      yield* fs.writeFileString(
        launcher,
        posixLauncherScript(path.join(root, ".oper8/runtime/versions/1.0.0/oper8")),
        { mode: 0o755 },
      );
      expect(yield* resolve(executable, path.join(root, "bin"))).toEqual({
        kind: "t3-launcher",
        launcher,
        baseDir,
      });
    }),
  );

  it.effect("follows an alias that links to the launcher symlink", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
      const baseDir = path.join(root, ".oper8");
      const executable = path.join(root, "data/oper8/runtime/versions/1.0.0/oper8");
      const launcher = path.join(root, "real/bin/oper8");
      yield* fs.makeDirectory(path.dirname(executable), { recursive: true });
      yield* fs.makeDirectory(path.dirname(launcher), { recursive: true });
      yield* fs.makeDirectory(path.join(root, "alias"));
      yield* fs.makeDirectory(path.join(root, "loop"));
      yield* fs.writeFileString(executable, "", { mode: 0o755 });
      yield* fs.symlink(path.join(root, "data/oper8"), baseDir);
      // `..` in a relative target counts from the link's real directory, not the one PATH named.
      yield* fs.symlink("../../.oper8/runtime/versions/1.0.0/oper8", launcher);
      yield* fs.symlink(path.dirname(launcher), path.join(root, "bin"));
      yield* fs.symlink("../bin/oper8", path.join(root, "alias/oper8"));
      yield* fs.symlink("b", path.join(root, "loop/a"));
      yield* fs.symlink("a", path.join(root, "loop/b"));
      const resolve = (invokedAs: string) =>
        resolveServerInstallation.pipe(
          Effect.provideService(HostProcess.ExecutablePath, executable),
          Effect.provideService(HostProcess.IsExecutable, true),
          Effect.provideService(HostProcess.InvokedAs, invokedAs),
          Effect.provideService(HostProcess.WorkingDirectory, root),
          Effect.provideService(HostProcess.Environment, { PATH: "alias" }),
          Effect.provideService(HostProcess.HomeDirectory, root),
          Effect.provideService(HostProcess.Platform, "linux"),
        );

      expect(yield* resolve("oper8")).toEqual({ kind: "t3-launcher", launcher, baseDir });
      expect(yield* resolve(path.join(root, "loop/a"))).toBeNull();
    }),
  );
});
