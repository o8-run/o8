import { EnvironmentId, ThreadId } from "@oper8/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { expect, it } from "vite-plus/test";

import { type EnvironmentThreadShell, presentThreadShell } from "./models.ts";
import { createO8MoodAtom } from "./o8Mood.ts";
import { v2ThreadShell } from "./orchestrationV2TestFixtures.ts";

const base = presentThreadShell(EnvironmentId.make("local"), v2ThreadShell);
const chat = (id: string, status: string, patch: object = {}) =>
  ({
    ...base,
    id: ThreadId.make(id),
    runtime: { ...base.runtime, status },
    latestRun: { ...base.latestRun, status: status === "running" ? "running" : "completed" },
    ...patch,
  }) as EnvironmentThreadShell;

it("counts work, knows who waits for you, and counts each finish once", () => {
  const shells = Atom.make<ReadonlyArray<EnvironmentThreadShell>>([]);
  const moodAtom = createO8MoodAtom(shells);
  const registry = AtomRegistry.make();
  registry.mount(moodAtom);
  const after = (...next: ReadonlyArray<EnvironmentThreadShell>) => {
    registry.set(shells, next);
    return registry.get(moodAtom);
  };
  const still = { working: 0, needsYou: false, finished: 0 };

  // Chats that were done before the app opened have not just finished.
  expect(after(chat("a", "ready"), chat("b", "ready"))).toEqual(still);
  expect(after(chat("a", "running"), chat("b", "running"))).toEqual({ ...still, working: 2 });
  expect(after(chat("a", "running", { hasPendingApprovals: true }), chat("b", "ready"))).toEqual({
    working: 0,
    needsYou: true,
    finished: 1,
  });
  expect(after(chat("a", "running"), chat("b", "ready")).needsYou).toBe(false);

  // Stopped by hand, or put away while it waits: nothing to show for either.
  const stopped = { latestRun: { ...base.latestRun, status: "interrupted" } };
  expect(after(chat("a", "ready", stopped), chat("b", "ready"))).toEqual({ ...still, finished: 1 });
  expect(
    after(chat("b", "ready", { hasPendingApprovals: true, archivedAt: "2026-12-28" })),
  ).toEqual({ ...still, finished: 1 });
  registry.dispose();
});
