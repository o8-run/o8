/* oxlint-disable effecttsgo/node-builtin-import -- spawns local desktop sidecar and managed Chrome processes via Node child_process/fs/net. */
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodePath from "node:path";

import {
  DEFAULT_O8_COMPUTER_USE_SETTINGS,
  O8ComputerUseError,
  O8ComputerUseSettings,
  type O8ComputerUseSnapshot,
  type O8ComputerUseUpdateInput,
} from "@oper8/contracts/o8ComputerUse";
import { SENSITIVE_APP_RULE_COUNT } from "@oper8/shared/o8/sensitive-apps";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { ServerConfig } from "../o8/extensionApi.ts";
import { evaluateComputerUseGuard } from "./SensitiveApps.ts";

const SETTINGS_FILENAME = "o8-computer-use.json";
const CHROME_PROFILE_DIRNAME = "o8-chrome-agent-profile";
const decodeSettings = Schema.decodeUnknownOption(O8ComputerUseSettings);

const refuse = (message: string) => new O8ComputerUseError({ message });

const CHROME_CANDIDATES_MAC = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary",
  "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
] as const;

const CHROME_CANDIDATES_LINUX = [
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/usr/bin/microsoft-edge",
] as const;

function firstExisting(candidates: ReadonlyArray<string | null | undefined>): string | null {
  for (const candidate of candidates) {
    if (!candidate) continue;
    const trimmed = candidate.trim();
    if (trimmed !== "" && NodeFS.existsSync(trimmed)) {
      return trimmed;
    }
  }
  return null;
}

function resolveBinaryOnPath(name: string): string | null {
  const pathEnv = process.env.PATH ?? "";
  const sep = NodePath.delimiter;
  for (const dir of pathEnv.split(sep)) {
    if (!dir) continue;
    const candidate = NodePath.join(dir, name);
    if (NodeFS.existsSync(candidate)) return candidate;
  }
  return null;
}

function resolveSidecarPath(configured: string | null): string | null {
  const envPath = process.env.O8_COMPUTER_USE_BINARY_PATH;
  return firstExisting([
    configured,
    envPath,
    resolveBinaryOnPath("open-computer-use"),
    "/Applications/Open Computer Use.app/Contents/MacOS/OpenComputerUse",
  ]);
}

function resolveChromePath(configured: string | null): string | null {
  // oxlint-disable-next-line oper8/no-global-process-runtime -- host platform lookup
  const platform = process.platform;
  const platformCandidates =
    platform === "darwin"
      ? CHROME_CANDIDATES_MAC
      : platform === "linux"
        ? CHROME_CANDIDATES_LINUX
        : [];
  return firstExisting([configured, ...platformCandidates]);
}

function allocateLoopbackPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = NodeNet.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address && typeof address === "object") {
        const port = address.port;
        server.close(() => resolve(port));
      } else {
        server.close(() => reject(new Error("Could not allocate debugging port.")));
      }
    });
  });
}

function invokeSidecarJsonRpc(input: {
  readonly binaryPath: string;
  readonly toolName: string;
  readonly args: Record<string, unknown>;
  readonly timeoutMs?: number;
}): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = NodeChildProcess.spawn(input.binaryPath, ["--mcp"], {
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let settled = false;

    const finish = (err: Error | null, output?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        child.kill("SIGTERM");
      } catch {
        // Already exited.
      }
      if (err) reject(err);
      else resolve(output ?? "");
    };

    // oxlint-disable-next-line effecttsgo/global-timers -- bounding one-shot child process lifetime inside Promise boundary
    const timer = setTimeout(() => {
      finish(new Error(`Computer use sidecar timed out running ${input.toolName}.`));
    }, input.timeoutMs ?? 20_000);

    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
      for (const line of stdout.split("\n")) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("{")) continue;
        try {
          const parsed = JSON.parse(trimmed) as {
            readonly id?: number;
            readonly result?: unknown;
            readonly error?: { readonly message?: string };
          };
          if (parsed.id === 2) {
            if (parsed.error) {
              finish(new Error(parsed.error.message ?? "Computer use tool error."));
            } else {
              finish(null, JSON.stringify(parsed.result ?? {}));
            }
            return;
          }
        } catch {
          // Wait for complete line.
        }
      }
    });

    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });

    child.on("error", (err) => finish(err));
    child.on("close", (code) => {
      if (!settled) {
        finish(
          new Error(
            `Computer use sidecar exited (${code ?? "unknown"})${stderr.trim() ? `: ${stderr.trim().slice(0, 400)}` : ""}`,
          ),
        );
      }
    });

    const initMsg = JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "oper8", version: "1.0.0" },
      },
    });
    const callMsg = JSON.stringify({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: input.toolName, arguments: input.args },
    });
    child.stdin.write(`${initMsg}\n${callMsg}\n`);
    child.stdin.end();
  });
}

export class ComputerUseService extends Context.Service<
  ComputerUseService,
  {
    readonly getSnapshot: Effect.Effect<O8ComputerUseSnapshot>;
    readonly subscribe: Stream.Stream<O8ComputerUseSnapshot>;
    readonly updateSettings: (
      input: O8ComputerUseUpdateInput,
    ) => Effect.Effect<O8ComputerUseSnapshot, O8ComputerUseError>;
    readonly launchChrome: Effect.Effect<O8ComputerUseSnapshot, O8ComputerUseError>;
    readonly stopChrome: Effect.Effect<O8ComputerUseSnapshot, O8ComputerUseError>;
    readonly callDesktopTool: (input: {
      readonly backendName: string;
      readonly args: Record<string, unknown>;
      readonly app?: string;
      readonly x?: number;
      readonly y?: number;
      readonly elementIndex?: number;
    }) => Effect.Effect<string, O8ComputerUseError>;
  }
>()("oper8/o8ComputerUse/ComputerUseService") {}

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const settingsPath = NodePath.join(config.baseDir, SETTINGS_FILENAME);
  const chromeProfileDir = NodePath.join(config.baseDir, CHROME_PROFILE_DIRNAME);
  const hub = yield* PubSub.sliding<O8ComputerUseSnapshot>(16);

  let chromeProcess: NodeChildProcess.ChildProcess | null = null;
  let chromePort: number | null = null;

  const readSettingsSync = (): O8ComputerUseSettings => {
    try {
      if (!NodeFS.existsSync(settingsPath)) return DEFAULT_O8_COMPUTER_USE_SETTINGS;
      const raw = JSON.parse(NodeFS.readFileSync(settingsPath, "utf8")) as unknown;
      const decoded = decodeSettings(raw);
      return decoded._tag === "Some" ? decoded.value : DEFAULT_O8_COMPUTER_USE_SETTINGS;
    } catch {
      return DEFAULT_O8_COMPUTER_USE_SETTINGS;
    }
  };

  const writeSettingsSync = (next: O8ComputerUseSettings) => {
    NodeFS.mkdirSync(NodePath.dirname(settingsPath), { recursive: true });
    NodeFS.writeFileSync(settingsPath, `${JSON.stringify(next, null, 2)}\n`, "utf8");
  };

  const buildSnapshot = (): O8ComputerUseSnapshot => {
    const settings = readSettingsSync();
    return {
      settings,
      resolvedBinaryPath: resolveSidecarPath(settings.binaryPath),
      resolvedChromePath: resolveChromePath(settings.chromeExecutablePath),
      chromeRunning: chromeProcess !== null && chromeProcess.exitCode === null,
      chromeDebuggingPort:
        chromeProcess !== null && chromeProcess.exitCode === null ? chromePort : null,
      blockedSensitiveAppRules: SENSITIVE_APP_RULE_COUNT,
    };
  };

  /** Whoever knows the port drives that browser, and no screen shows it. */
  const forScreens = (snap: O8ComputerUseSnapshot): O8ComputerUseSnapshot => ({
    ...snap,
    chromeDebuggingPort: null,
  });

  const publish = Effect.fn("O8ComputerUse.publish")(function* () {
    const snap = buildSnapshot();
    yield* PubSub.publish(hub, forScreens(snap));
    return forScreens(snap);
  });

  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      if (chromeProcess && chromeProcess.exitCode === null) {
        try {
          chromeProcess.kill("SIGTERM");
        } catch {
          // Best-effort cleanup on server exit.
        }
      }
      chromeProcess = null;
      chromePort = null;
    }),
  );

  const updateSettings = Effect.fn("O8ComputerUse.updateSettings")(function* (
    input: O8ComputerUseUpdateInput,
  ) {
    const current = readSettingsSync();
    const next: O8ComputerUseSettings = {
      enabled: input.enabled ?? current.enabled,
      allowCoordinateFallback: input.allowCoordinateFallback ?? current.allowCoordinateFallback,
      binaryPath: input.binaryPath !== undefined ? input.binaryPath : current.binaryPath,
      chromeEnabled: input.chromeEnabled ?? current.chromeEnabled,
      chromeExecutablePath:
        input.chromeExecutablePath !== undefined
          ? input.chromeExecutablePath
          : current.chromeExecutablePath,
    };
    yield* Effect.try({
      try: () => writeSettingsSync(next),
      catch: (cause) =>
        refuse(
          `Could not save computer-use settings: ${cause instanceof Error ? cause.message : String(cause)}`,
        ),
    });
    return yield* publish();
  });

  const launchChrome = Effect.fn("O8ComputerUse.launchChrome")(function* () {
    const current = buildSnapshot();
    if (current.chromeRunning) return current;
    if (current.resolvedChromePath === null) {
      return yield* refuse(
        "No Chrome, Brave, or Edge executable was found. Set a path in Settings → Tools.",
      );
    }
    const port = yield* Effect.tryPromise({
      try: () => allocateLoopbackPort(),
      catch: (cause) =>
        refuse(
          `Could not allocate Chrome CDP port: ${cause instanceof Error ? cause.message : String(cause)}`,
        ),
    });
    const executablePath = current.resolvedChromePath;
    yield* Effect.try({
      try: () => {
        NodeFS.mkdirSync(chromeProfileDir, { recursive: true });
        const child = NodeChildProcess.spawn(
          executablePath,
          [
            `--remote-debugging-port=${port}`,
            `--user-data-dir=${chromeProfileDir}`,
            "--no-first-run",
            "--no-default-browser-check",
          ],
          { stdio: "ignore" },
        );
        chromeProcess = child;
        chromePort = port;
        child.once("exit", () => {
          if (chromeProcess === child) {
            chromeProcess = null;
            chromePort = null;
          }
        });
      },
      catch: (cause) =>
        refuse(
          `Could not launch Chrome: ${cause instanceof Error ? cause.message : String(cause)}`,
        ),
    });
    return yield* publish();
  });

  const killChromeSync = () => {
    if (chromeProcess && chromeProcess.exitCode === null) {
      try {
        chromeProcess.kill("SIGTERM");
      } catch {
        // Ignore already-stopped process.
      }
    }
    chromeProcess = null;
    chromePort = null;
  };

  const stopChrome = Effect.fn("O8ComputerUse.stopChrome")(function* () {
    yield* Effect.sync(killChromeSync);
    return yield* publish();
  });

  const callDesktopTool = Effect.fn("O8ComputerUse.callDesktopTool")(function* (input: {
    readonly backendName: string;
    readonly args: Record<string, unknown>;
    readonly app?: string;
    readonly x?: number;
    readonly y?: number;
    readonly elementIndex?: number;
  }) {
    const snap = buildSnapshot();
    const blocked = evaluateComputerUseGuard({
      enabled: snap.settings.enabled,
      allowCoordinateFallback: snap.settings.allowCoordinateFallback,
      ...(input.app === undefined ? {} : { app: input.app }),
      action: input.backendName === "click" || input.backendName === "type",
      ...(input.x === undefined ? {} : { x: input.x }),
      ...(input.y === undefined ? {} : { y: input.y }),
      ...(input.elementIndex === undefined ? {} : { elementIndex: input.elementIndex }),
    });
    if (blocked !== null) return yield* refuse(blocked);
    if (snap.resolvedBinaryPath === null) {
      return yield* refuse(
        "No open-computer-use binary found. Install open-computer-use or set its path in Settings → Tools.",
      );
    }
    const binaryPath = snap.resolvedBinaryPath;
    return yield* Effect.tryPromise({
      try: () =>
        invokeSidecarJsonRpc({
          binaryPath,
          toolName: input.backendName,
          args: input.args,
        }),
      catch: (cause) => refuse(cause instanceof Error ? cause.message : String(cause)),
    });
  });

  const subscribe = Stream.unwrap(
    Effect.sync(() =>
      Stream.concat(Stream.make(forScreens(buildSnapshot())), Stream.fromPubSub(hub)),
    ),
  );

  return ComputerUseService.of({
    getSnapshot: Effect.sync(buildSnapshot),
    subscribe,
    updateSettings,
    launchChrome: launchChrome(),
    stopChrome: stopChrome(),
    callDesktopTool,
  });
});

export const layer = Layer.effect(ComputerUseService, make);
