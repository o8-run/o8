import type { RuntimeSubagent } from "@oper8/client-runtime/state/subagentRuntime";
import { describe, expect, it } from "vite-plus/test";

import {
  currentMission,
  isStoppedWorker,
  MISSION_LINGER_MS,
  missionWorkerLine,
} from "./missionBoard.logic";

const at = (minutes: number) => new Date(Date.UTC(2026, 10, 30, 12, minutes)).toISOString();

function worker(
  id: string,
  start: number,
  end: number | null,
  extra: Partial<RuntimeSubagent> = {},
): RuntimeSubagent {
  return {
    id,
    kind: "subagent",
    title: id,
    role: null,
    model: null,
    effort: null,
    status: end === null ? "running" : "completed",
    activationCount: 1,
    usage: null,
    progress: null,
    lastToolName: null,
    result: null,
    error: null,
    outputFile: null,
    parentAgentId: null,
    agentIndex: null,
    phaseIndex: null,
    phaseTitle: null,
    attempt: null,
    workflowName: null,
    phases: [],
    runHandles: null,
    childThreadId: null,
    recentActivity: [],
    firstSeenAt: at(start),
    startedAt: at(start),
    completedAt: end === null ? null : at(end),
    updatedAt: at(end ?? start),
    ...extra,
  };
}

describe("current mission", () => {
  it("keeps the latest overlapping round and leaves earlier rounds out", () => {
    const mission = currentMission(
      [
        worker("old", 0, 5),
        worker("a", 20, 30),
        worker("b", 22, null),
        worker("c", 25, 28, { status: "failed" }),
      ],
      Date.parse(at(31)),
    );
    expect(mission?.workers.map((entry) => entry.id)).toEqual(["a", "b", "c"]);
    expect(mission).toMatchObject({ id: "a", working: 1, done: 1, failed: 1, completedAt: null });
  });

  it("joins a worker that starts within a minute of the last one finishing", () => {
    const mission = currentMission([worker("a", 0, 5), worker("b", 5, 9)], Date.parse(at(10)));
    expect(mission?.workers).toHaveLength(2);
    expect(mission?.completedAt).toBe(Date.parse(at(9)));
  });

  it("leaves the board once the mission has been over for the linger", () => {
    const end = Date.parse(at(9));
    expect(currentMission([worker("a", 0, 9)], end + MISSION_LINGER_MS - 1)).not.toBeNull();
    expect(currentMission([worker("a", 0, 9)], end + MISSION_LINGER_MS + 1)).toBeNull();
    expect(currentMission([], end)).toBeNull();
  });
});

describe("mission worker line", () => {
  it("shows progress while working and the result's first real line after", () => {
    expect(missionWorkerLine(worker("a", 0, null, { progress: "Reading the router" }))).toBe(
      "Reading the router",
    );
    expect(missionWorkerLine(worker("a", 0, 2, { result: "\n## Done\nAll green" }))).toBe("Done");
    expect(missionWorkerLine(worker("a", 0, 2, { result: "- **What it is:** a `cli`" }))).toBe(
      "What it is: a cli",
    );
    expect(missionWorkerLine(worker("a", 0, 2))).toBeNull();
  });
});

describe("stopped workers", () => {
  it("reads a stop the user made as stopped, not failed, with no error line", () => {
    const stopped = worker("a", 0, 2, {
      status: "failed",
      error: "Error: [Request interrupted by user for tool use]",
    });
    expect(isStoppedWorker(stopped)).toBe(true);
    expect(missionWorkerLine(stopped)).toBeNull();
    const mission = currentMission(
      [stopped, worker("b", 0, 2, { status: "failed", error: "boom" })],
      Date.parse(at(3)),
    );
    expect(mission).toMatchObject({ stopped: 1, failed: 1, done: 0 });
  });

  it("shortens a long path to its last two parts", () => {
    expect(
      missionWorkerLine(
        worker("a", 0, null, { progress: "Reading ~/repo/apps/web/src/components/ui/sheet.tsx" }),
      ),
    ).toBe("Reading …/ui/sheet.tsx");
  });
});

describe("mission turns", () => {
  it("drops finished workers from an earlier turn even when the next turn follows at once", () => {
    const mission = currentMission(
      [worker("old-done", 0, 5), worker("old-going", 1, null), worker("new", 5, null)],
      Date.parse(at(6)),
      new Map([
        ["old-done", "turn-1"],
        ["old-going", "turn-1"],
        ["new", "turn-2"],
      ]),
    );
    expect(mission?.workers.map((entry) => entry.id)).toEqual(["old-going", "new"]);
  });
});
