import { EnvironmentId, ProjectId, ThreadId } from "@oper8/contracts/baseSchemas";
import { expect, it } from "vite-plus/test";

import { type EnvironmentThreadShell, presentThreadShell } from "./models.ts";
import { o8ProjectChats } from "./o8ProjectChats.ts";
import { v2ThreadShell } from "./orchestrationV2TestFixtures.ts";

const iMac = EnvironmentId.make("imac");
const box = EnvironmentId.make("box");
const at = (hour: number) => `2026-12-30T${String(hour).padStart(2, "0")}:00:00.000Z`;

const chat = (
  title: string,
  project: string,
  hour: number,
  patch: object = {},
  environmentId = iMac,
) => {
  const base = presentThreadShell(environmentId, v2ThreadShell);
  return {
    ...base,
    id: ThreadId.make(title),
    projectId: ProjectId.make(project),
    title,
    runtime: null,
    latestRun: null,
    latestUserMessageAt: at(hour),
    ...patch,
  } as EnvironmentThreadShell;
};
const atWork = (hour: number) => ({
  runtime: { status: "running", activityStartedAt: at(hour) },
});
const group = (name: string, ...environments: ReadonlyArray<EnvironmentId>) => ({
  name,
  memberProjectRefs: environments.map((environmentId) => ({
    environmentId,
    projectId: ProjectId.make(name),
  })),
});

it("puts projects with a chat at work first and joins one project on two computers", () => {
  const { working, earlier } = o8ProjectChats({
    groups: [group("empty", iMac), group("old", iMac), group("busy", iMac, box), group("new", box)],
    shells: [
      chat("old chat", "old", 2),
      chat("new chat", "new", 9, {}, box),
      chat("resting", "busy", 8),
      chat("resting before", "busy", 7),
      chat("just started", "busy", 3, atWork(6)),
      chat("long at work", "busy", 1, atWork(4), box),
      chat("asks", "old", 1, { ...atWork(5), hasPendingApprovals: true }),
      chat("archived", "old", 10, { archivedAt: at(10) }),
      chat("put off", "old", 10, { snoozedAt: at(1), snoozedUntil: "2999-01-01T00:00:00.000Z" }),
      chat("of a hidden project", "hidden", 10),
    ],
    now: at(12),
    most: 3,
  });
  const shown = (projects: typeof working) =>
    projects.map(({ group: { name }, chats }) => [name, chats.map(({ title }) => title)]);
  expect(shown(working)).toEqual([["busy", ["long at work", "just started", "resting"]]]);
  expect(shown(earlier)).toEqual([
    ["new", ["new chat"]],
    ["old", ["old chat", "asks"]],
  ]);
});
