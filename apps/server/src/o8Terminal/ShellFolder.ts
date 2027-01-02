import type { O8TerminalLocateResult } from "@oper8/contracts/o8Terminal";
import type { TerminalSessionInput } from "@oper8/contracts/terminal";
import * as HostProcess from "@oper8/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";

import * as ProcessRunner from "../processRunner.ts";
import * as TerminalManager from "../terminal/Manager.ts";

/** These show a shell that stands somewhere else, so their own folder says nothing. */
const ELSEWHERE =
  /^(?:tmux|screen|zellij|ssh|mosh|mosh-client|et|docker|podman|kubectl|limactl|sudo|su|doas)\b/;

// `ulimit` because macOS lsof closes every descriptor it could have; the locale keeps names like
// `é` readable. The last program started in front is asked before the shell it runs in.
const MACOS_FOLDERS = `ulimit -n 256 2>/dev/null
front=$(/bin/ps -o tpgid= -p "$1" | tr -d ' ')
[ "\${front:-0}" -gt 0 ] 2>/dev/null || front=$1
LC_ALL=en_US.UTF-8 exec /usr/sbin/lsof -nP -w +c 0 -a -d cwd -p "$front,$1" -Fcn`;

interface StandingProcess {
  readonly pid: number;
  readonly command: string;
  readonly cwd: string;
}

function parseLsof(output: string): ReadonlyArray<StandingProcess> {
  return output.split(/^p/m).flatMap((block) => {
    const [pid = "", ...fields] = block.split("\n");
    const field = (key: string) => fields.find((line) => line.startsWith(key))?.slice(1);
    const cwd = field("n");
    return cwd?.startsWith("/") ? [{ pid: Number(pid), command: field("c") ?? "", cwd }] : [];
  });
}

/** Where a path typed now would start: the program in front, or the shell when it has gone. */
export function standingFolder(
  processes: ReadonlyArray<StandingProcess>,
  shellPid: number,
): string | null {
  const front = processes.find((process) => process.pid !== shellPid) ?? processes[0];
  return front === undefined || ELSEWHERE.test(front.command) ? null : front.cwd;
}

export class ShellFolder extends Context.Service<
  ShellFolder,
  {
    /** Never fails: a folder it cannot read is unknown. */
    readonly locate: (input: TerminalSessionInput) => Effect.Effect<O8TerminalLocateResult>;
  }
>()("oper8/o8Terminal/ShellFolder") {}

const make = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const processRunner = yield* ProcessRunner.ProcessRunner;
  const terminals = yield* TerminalManager.TerminalManager;
  const platform = yield* HostProcess.Platform;

  const linuxProcess = Effect.fnUntraced(function* (pid: number) {
    const cwd = yield* fileSystem.readLink(`/proc/${pid}/cwd`);
    const command = yield* fileSystem.readFileString(`/proc/${pid}/comm`);
    return { pid, command, cwd };
  });

  const standingProcesses = Effect.fnUntraced(function* (shellPid: number) {
    if (platform === "darwin") {
      const result = yield* processRunner.run({
        command: "/bin/sh",
        args: ["-c", MACOS_FOLDERS, "sh", String(shellPid)],
        timeout: "2 seconds",
      });
      return parseLsof(result.stdout);
    }
    if (platform !== "linux") return [];
    const stat = yield* fileSystem.readFileString(`/proc/${shellPid}/stat`);
    const front = TerminalManager.parseProcStatForegroundProcessGroup(stat);
    const pids = front !== null && front > 0 && front !== shellPid ? [front, shellPid] : [shellPid];
    const found = yield* Effect.forEach(pids, (pid) => Effect.option(linuxProcess(pid)));
    return found.flatMap((process) => (process._tag === "Some" ? [process.value] : []));
  });

  const locate = Effect.fn("ShellFolder.locate")(
    function* (input: TerminalSessionInput): Effect.fn.Return<O8TerminalLocateResult, unknown> {
      const terminal = (yield* terminals.listMetadata).find(
        (candidate) =>
          candidate.threadId === input.threadId && candidate.terminalId === input.terminalId,
      );
      if (terminal?.status !== "running" || terminal.pid === null) return { cwd: null };
      const processes = yield* standingProcesses(terminal.pid);
      const folder = standingFolder(processes, terminal.pid);
      if (folder === null || !(yield* fileSystem.exists(folder))) return { cwd: null };
      // The system names the real folder; clients know the project by the name it was opened with.
      const opened = yield* fileSystem.realPath(terminal.cwd);
      const inside = folder === opened || folder.startsWith(`${opened}/`);
      return { cwd: inside ? terminal.cwd + folder.slice(opened.length) : folder };
    },
    Effect.orElseSucceed(() => ({ cwd: null })),
  );

  return ShellFolder.of({ locate });
});

export const layer = Layer.effect(ShellFolder, make).pipe(Layer.provide(ProcessRunner.layer));
