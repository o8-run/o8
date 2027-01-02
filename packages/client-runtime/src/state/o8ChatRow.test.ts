import { EnvironmentId, ThreadId } from "@oper8/contracts/baseSchemas";
import { ProviderInstanceId } from "@oper8/contracts/providerInstance";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { expect, it, vi } from "vite-plus/test";

import { previewThreads } from "../threadRowPreviewThreads.ts";
import type { EnvironmentThreadShell } from "./models.ts";
import { createO8ChatRowAtom, type O8ChatRow, o8ChatRow } from "./o8ChatRow.ts";

const NOW = "2026-06-02T00:00:00.000Z";
const environmentId = EnvironmentId.make("environment-1");
const sample = previewThreads({
  environmentId,
  providerInstanceId: ProviderInstanceId.make("codex"),
  now: Date.parse(NOW),
  random: null,
})[1]!.thread;

type State = "works" | "rests" | "asks";

/** Listed the latest sent first, as the Working shelf does. */
const chat = (id: string, minute: number, state: State, more = {}): EnvironmentThreadShell => ({
  ...sample,
  id: ThreadId.make(id),
  title: id,
  pinnedAt: null,
  settledOverride: null,
  hasPendingApprovals: state === "asks",
  hasPendingUserInput: false,
  remoteWorking: state === "works",
  createdAt: "2026-05-01T00:00:00.000Z",
  latestUserAuthoredMessageAt: `2026-06-01T00:${10 + minute}:00.000Z`,
  ...more,
});

const row = (threads: ReadonlyArray<EnvironmentThreadShell>, open: string, previous?: O8ChatRow) =>
  o8ChatRow({
    threads,
    openKey: `${environmentId}:${open}`,
    previous,
    now: NOW,
    workingShelfEnabled: true,
    isWorking: (thread) => thread.remoteWorking === true && !thread.hasPendingApprovals,
  });
const names = (chats: O8ChatRow) => chats.map((entry) => entry.threadId);

it("holds the open chat, the working ones and the ones that need the owner, in list order", () => {
  const threads = [
    chat("early", 1, "works"),
    chat("rests", 2, "rests"),
    chat("late", 3, "works"),
    chat("asks", 0, "asks"),
    chat("pinned", 0, "works", { pinnedAt: NOW }),
    chat("snoozed", 4, "works", { snoozedAt: NOW, snoozedUntil: "2026-06-03T00:00:00.000Z" }),
    chat("archived", 5, "works", { archivedAt: NOW }),
  ];
  expect(names(row(threads, "late"))).toEqual(["pinned", "asks", "late", "early"]);
  expect(row(threads, "late").map((entry) => entry.needsYou)).toEqual([false, true, false, false]);
  expect(names(row(threads, "rests"))).toEqual(["pinned", "asks", "rests", "late", "early"]);
  expect(names(row([chat("alone", 1, "works"), chat("rests", 2, "rests")], "alone"))).toEqual([
    "alone",
  ]);
});

it("keeps the open chat where it was when it finishes, also when its neighbour finishes", () => {
  const working = [chat("a", 3, "works"), chat("b", 2, "works"), chat("c", 1, "works")];
  const before = row(working, "b");
  const finished = [working[0]!, chat("b", 2, "rests"), working[2]!];
  expect(names(before)).toEqual(["a", "b", "c"]);
  expect(names(row(finished, "b"))).toEqual(["b", "a", "c"]);
  const after = row(finished, "b", before);
  expect(names(after)).toEqual(["a", "b", "c"]);
  const alsoLeft = [chat("a", 3, "rests"), finished[1]!, finished[2]!, chat("d", 0, "works")];
  expect(names(row(alsoLeft, "b", after))).toEqual(["b", "c", "d"]);
});

it("settles once a chat has finished, with the row still on screen", () => {
  vi.useFakeTimers({ now: Date.parse(NOW) });
  const registry = AtomRegistry.make();
  try {
    let reads = 0;
    const counted = (thread: EnvironmentThreadShell) =>
      Object.defineProperty({ ...thread }, "runtime", {
        enumerable: true,
        get: () => {
          // Without a limit the endless loop this guards against would hang the run.
          if (++reads > 1_000) throw new Error("The row never stops recomputing");
          return null;
        },
      });
    const threads = Atom.make([chat("open", 1, "rests"), counted(chat("other", 2, "works"))]);
    const rowAtom = createO8ChatRowAtom({
      threadShellsAtom: threads,
      queuedThreadKeysAtom: Atom.make(new Set<string>()),
      workingShelfEnabledAtom: Atom.make(true),
      projectFoldersAtom: Atom.make(null),
    })(`${environmentId}:open`);
    registry.mount(rowAtom);
    expect(names(registry.get(rowAtom))).toEqual(["other", "open"]);

    registry.set(threads, [chat("open", 1, "rests"), counted(chat("other", 2, "rests"))]);
    vi.advanceTimersByTime(5_000);
    expect(names(registry.get(rowAtom))).toEqual(["open"]);
  } finally {
    registry.dispose();
    vi.useRealTimers();
  }
});
