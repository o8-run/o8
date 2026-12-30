import { EnvironmentId, RunId, ThreadId } from "@oper8/contracts/baseSchemas";
import type { O8BotState } from "@oper8/contracts/o8Bots";
import type { O8NextSteps } from "@oper8/contracts/o8StartPage";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { expect, it, vi } from "vite-plus/test";

import type { EnvironmentServerConfig } from "../connection/presentation.ts";
import { presentThreadShell } from "./models.ts";
import type { O8Need } from "./o8NeedsYou.ts";
import { createO8StartPageAtom } from "./o8StartPage.ts";
import { v2ThreadShell } from "./orchestrationV2TestFixtures.ts";

const local = EnvironmentId.make("local");
const older = EnvironmentId.make("older");
const at = (hour: number, day = 30) => `2026-12-${day}T${String(hour).padStart(2, "0")}:00:00.000Z`;

const shell = (id: string, patch: object, environmentId = local) => ({
  ...presentThreadShell(environmentId, v2ThreadShell),
  id: ThreadId.make(id),
  title: id,
  latestUserMessageAt: at(1, 20),
  latestUserAuthoredMessageAt: at(1, 20),
  lastVisitedAt: at(9),
  ...patch,
});
const ended = (hour: number, status = "completed") => ({
  status,
  latestRun: {
    runId: RunId.make(`run-${hour}`),
    status,
    requestedAt: at(hour - 1),
    startedAt: at(hour - 1),
    completedAt: at(hour),
  },
});

it("sorts the chats by what they still need from an owner who was away", () => {
  vi.useFakeTimers({ now: Date.parse(at(18)) });
  const seen = ended(8);
  const shells = [
    shell("done early", ended(10)),
    shell("done late", { ...ended(12), latestUserAuthoredMessageAt: at(11) }),
    shell("broke", ended(11, "failed")),
    shell("put away", { ...ended(12), settledOverride: "settled" }),
    shell("put off", { ...ended(12), snoozedAt: at(1), snoozedUntil: "2999-01-01T00:00:00.000Z" }),
    shell("asks", ended(12)),
    shell("bot", ended(14)),
    shell("job it told about", ended(13)),
    shell("job it did not tell about", ended(15)),
    shell("resting", { ...seen, latestUserAuthoredMessageAt: at(20, 29) }),
    shell("resting long", seen),
    shell("on an older computer", seen, older),
  ];
  const step = (id: string, day: number) => ({
    threadId: ThreadId.make(id),
    text: `next in ${id}`,
    at: at(1, day),
  });
  const asked: Array<EnvironmentId> = [];
  const page = createO8StartPageAtom({
    threadShellsAtom: Atom.make(shells),
    needsAtom: Atom.make([
      { thread: { environmentId: local, threadId: ThreadId.make("asks") } } as O8Need,
    ]),
    connectedEnvironmentIdsAtom: Atom.make([local, older]),
    serverConfigsAtom: Atom.make(
      new Map(
        [local, older].map((id) => [
          id,
          {
            environment: { capabilities: { o8StartPage: id === local } },
          } as EnvironmentServerConfig,
        ]),
      ),
    ),
    botsAtom: () =>
      Atom.make(
        AsyncResult.success({
          bots: [{ id: "b", threadId: "bot" }],
          runs: ["bot", "job it told about", "job it did not tell about"].map((runThreadId) => ({
            botId: "b",
            runThreadId,
          })),
        } as unknown as O8BotState),
      ),
    nextStepsAtom: (environmentId) => {
      asked.push(environmentId);
      return Atom.make(
        AsyncResult.success<O8NextSteps>({
          steps: [step("done late", 29), step("resting long", 10), step("resting", 29)],
        }),
      );
    },
  });
  const registry = AtomRegistry.make();
  const { finished, toPickUp, since } = registry.get(page);
  registry.dispose();
  vi.useRealTimers();

  expect(finished.map(({ title, failed, runId }) => [title, failed, runId])).toEqual([
    ["job it did not tell about", false, "run-15"],
    ["bot", false, "run-14"],
    ["done late", false, "run-12"],
    ["broke", true, "run-11"],
    ["done early", false, "run-10"],
  ]);
  // Its result comes before its next step, and a step from weeks ago is not where they left off.
  expect(toPickUp.map(({ step }) => step)).toEqual(["next in resting"]);
  expect(asked).toEqual([local]);
  expect(since).toEqual(["done late", "resting"]);
});
