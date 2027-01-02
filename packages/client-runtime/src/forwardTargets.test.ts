import { EnvironmentId, ProjectId, ThreadId } from "@oper8/contracts/baseSchemas";
import { expect, it } from "vite-plus/test";

import { forwardTargets } from "./forwardTargets.ts";
import type { EnvironmentProject, EnvironmentThreadShell } from "./state/models.ts";
import { makeThreadOpenLedger } from "./state/threadSearch.ts";

const here = EnvironmentId.make("here");
const laptop = EnvironmentId.make("laptop");
const offline = EnvironmentId.make("offline");

const project = (environmentId: EnvironmentId, id: string, repository = id) =>
  ({
    environmentId,
    id: ProjectId.make(id),
    title: id,
    workspaceRoot: `/work/${id}`,
    repositoryIdentity: {
      canonicalKey: `github.com/acme/${repository}`,
      rootPath: `/work/${id}`,
      locator: { source: "git-remote", remoteName: "origin", remoteUrl: "" },
    },
  }) as unknown as EnvironmentProject;

const thread = (
  environmentId: EnvironmentId,
  projectId: string,
  id: string,
  day: number,
  overrides: Partial<EnvironmentThreadShell> = {},
) =>
  ({
    environmentId,
    projectId: ProjectId.make(projectId),
    id: ThreadId.make(id),
    title: id,
    archivedAt: null,
    lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: ThreadId.make(id) },
    latestUserMessageAt: `2026-12-0${day}T00:00:00.000Z`,
    createdAt: `2026-12-0${day}T00:00:00.000Z`,
    updatedAt: `2026-12-0${day}T00:00:00.000Z`,
    ...overrides,
  }) as unknown as EnvironmentThreadShell;

it("offers the same project's chats first, then recent ones, and only chats that can take a draft", () => {
  const threads = [
    thread(here, "app", "source", 9),
    thread(here, "app", "older sibling", 1),
    thread(laptop, "app-copy", "sibling on the laptop", 2),
    thread(here, "site", "recent elsewhere", 8),
    thread(here, "site", "old elsewhere", 3),
    thread(offline, "site", "machine is off", 7),
    thread(here, "app", "archived", 7, { archivedAt: "2026-12-08T00:00:00.000Z" as never }),
  ];
  const titles = (query: string) =>
    forwardTargets({
      threads,
      source: { environmentId: here, threadId: ThreadId.make("source") },
      connected: [here, laptop],
      query,
      projects: [
        project(here, "app"),
        project(laptop, "app-copy", "app"),
        project(here, "site"),
        project(offline, "site"),
      ],
      grouping: { sidebarProjectGroupingMode: "repository", sidebarProjectGroupingOverrides: {} },
      threadOpens: makeThreadOpenLedger(),
    }).map((target) => target.thread.title);

  expect(titles("")).toEqual([
    "sibling on the laptop",
    "older sibling",
    "recent elsewhere",
    "old elsewhere",
  ]);
  expect(titles("elsew")).toEqual(["recent elsewhere", "old elsewhere"]);
  expect(titles("site old")).toEqual(["old elsewhere"]);
});
