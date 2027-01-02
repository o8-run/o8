import type { RuntimeSubagent } from "@oper8/client-runtime/state/subagentRuntime";
import { isTerminalSubagentStatus } from "@oper8/client-runtime/state/subagentRuntime";

/** Workers that start within this long of the last one finishing still belong to its mission. */
const MISSION_JOIN_GAP_MS = 60_000;
/** A finished mission stays on the board this long, so its result can be read and opened. */
export const MISSION_LINGER_MS = 30 * 60_000;

export interface Mission {
  /** Stable for the mission's life: its first worker's id. */
  readonly id: string;
  readonly startedAt: number;
  /** Null while any worker is still going. */
  readonly completedAt: number | null;
  readonly workers: ReadonlyArray<RuntimeSubagent>;
  readonly working: number;
  readonly done: number;
  readonly failed: number;
  /** Workers the user stopped: an ending they chose, so it is not counted as a failure. */
  readonly stopped: number;
}

const startOf = (worker: RuntimeSubagent) => Date.parse(worker.startedAt ?? worker.firstSeenAt);

const endOf = (worker: RuntimeSubagent): number | null =>
  isTerminalSubagentStatus(worker.status) || worker.status === "idle"
    ? Date.parse(worker.completedAt ?? worker.updatedAt)
    : null;

/** A worker the user stopped. Providers report some of these as a failure with this message. */
export function isStoppedWorker(worker: RuntimeSubagent): boolean {
  if (worker.status === "cancelled" || worker.status === "interrupted") return true;
  return (
    worker.status === "failed" && /interrupted by user/i.test(worker.error ?? worker.result ?? "")
  );
}

/**
 * The thread's current mission: the latest run of delegated workers whose lives overlap or follow
 * within a minute. Earlier, separate rounds of delegation are history and stay off the board.
 * Null when the thread has delegated nothing, or its last mission ended longer ago than the linger.
 */
export function currentMission(
  subagents: ReadonlyArray<RuntimeSubagent>,
  now: number,
  /** The parent turn that sent each worker out, by worker id. A new turn starts a new mission. */
  turnOf: ReadonlyMap<string, string | null> = new Map(),
): Mission | null {
  const top = subagents
    .filter((worker) => worker.parentAgentId === null && worker.kind !== "workflow_agent")
    .toSorted((left, right) => startOf(left) - startOf(right));
  // Workers from an earlier turn stay only while they are still going.
  const lastWorker = top.at(-1);
  const latestTurn = lastWorker === undefined ? undefined : turnOf.get(lastWorker.id);
  const workers =
    latestTurn === undefined || latestTurn === null
      ? top
      : top.filter((worker) => turnOf.get(worker.id) === latestTurn || endOf(worker) === null);
  let wave: RuntimeSubagent[] = [];
  let waveEnd: number | null = 0;
  for (const worker of workers) {
    if (wave.length > 0 && waveEnd !== null && startOf(worker) > waveEnd + MISSION_JOIN_GAP_MS) {
      wave = [];
      waveEnd = 0;
    }
    wave.push(worker);
    const end = endOf(worker);
    waveEnd = waveEnd === null || end === null ? null : Math.max(waveEnd, end);
  }
  const first = wave[0];
  if (first === undefined) return null;
  if (waveEnd !== null && now - waveEnd > MISSION_LINGER_MS) return null;
  const stopped = wave.filter(isStoppedWorker).length;
  const failed = wave.filter(
    (worker) => worker.status === "failed" && !isStoppedWorker(worker),
  ).length;
  const working = wave.filter((worker) => endOf(worker) === null).length;
  return {
    id: first.id,
    startedAt: startOf(first),
    completedAt: waveEnd,
    workers: wave,
    working,
    failed,
    stopped,
    done: wave.length - working - failed - stopped,
  };
}

/** The one line a card shows under its title: what the worker is doing, or how it ended. */
export function missionWorkerLine(worker: RuntimeSubagent): string | null {
  if (isStoppedWorker(worker)) return null;
  const text =
    worker.error ??
    (isTerminalSubagentStatus(worker.status)
      ? worker.result
      : (worker.progress ?? worker.recentActivity.at(-1)?.summary ?? null));
  const line = text
    ?.split("\n")
    .map((part) =>
      part
        .replace(/^[#>*\-\s]+/, "")
        .replace(/\*\*|`/g, "")
        .trim(),
    )
    .find((part) => part.length > 0);
  // A long path would be cut mid-word; its last two parts say which file.
  return line === undefined ? null : line.replace(/(?:~|\/)[\w.\-/]*\/([\w.-]+\/[\w.-]+)/g, "…/$1");
}
