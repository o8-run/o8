import { EnvironmentId, ProjectId, RunId, ThreadId } from "@oper8/contracts/baseSchemas";
import { O8BotId, type O8BotRun } from "@oper8/contracts/o8Bots";
import { expect, it } from "vite-plus/test";

import { o8BotPage } from "./o8BotPage.ts";

const environmentId = EnvironmentId.make("here");
const botId = O8BotId.make("scout");
const chat = ThreadId.make("scout-chat");

const run = (id: string, at: string, change: Partial<O8BotRun> = {}): O8BotRun => ({
  id,
  botId,
  runThreadId: ThreadId.make(`chat-of-${id}`),
  title: id,
  status: "completed",
  summary: id,
  createdAt: `2026-12-${at}Z`,
  updatedAt: `2026-12-${at}Z`,
  ...change,
});

const quiet = {
  hasActionableProposedPlan: false,
  hasPendingApprovals: false,
  hasPendingUserInput: false,
  interactionMode: "default",
  latestRun: null,
  runtime: null,
} as const;

const scout = {
  id: botId,
  name: "Scout",
  handle: "scout",
  instructions: "",
  projectId: ProjectId.make("p"),
  threadId: chat,
  modelSelection: null,
  runtimeMode: "approval-required",
  memoryMode: "managed_by_o8",
  avatar: { color: "#2a3ff0", glyph: "SC" },
  archivedAt: null,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
} as const;

it("tells which chats are read with the page, but not one with an answer that is only there", () => {
  const job = run("job", "29T09:00:00.000");
  const chatEndedAt = "2026-12-29T09:01:00.000Z";
  const unseen = (spokeAt: string) =>
    o8BotPage({
      state: { bots: [scout], memories: [], runs: [job], reports: [] },
      environmentId,
      botId,
      needs: [],
      tasks: [],
      shellOf: (id) => ({
        ...quiet,
        latestRun: {
          runId: RunId.make("r"),
          assistantMessageId: null,
          status: "completed",
          requestedAt: job.createdAt,
          startedAt: job.createdAt,
          completedAt: id === chat ? chatEndedAt : job.updatedAt,
        },
        lastVisitedAt: "2026-12-28T00:00:00.000Z",
        latestUserMessageAt: spokeAt,
      }),
      now: "2026-12-29T12:00:00.000Z",
    })!.unseen;
  const ofJob = { threadId: job.runThreadId, at: job.updatedAt };
  expect(unseen("2026-12-28T00:00:00.000Z")).toEqual([{ threadId: chat, at: chatEndedAt }, ofJob]);
  expect(unseen("2026-12-29T09:30:00.000Z")).toEqual([ofJob]);
});

it("keeps a run that needs the person in front until they speak to the bot or it runs again", () => {
  const page = (runs: ReadonlyArray<O8BotRun>, spokeAt: string | null = null) =>
    o8BotPage({
      state: {
        bots: [scout],
        memories: [],
        runs,
        reports: [{ botId, runId: "newest", text: "All of it" }],
      },
      environmentId,
      botId,
      needs: [],
      tasks: [],
      shellOf: (id) => (id === chat ? { ...quiet, latestUserMessageAt: spokeAt } : null),
      now: "2026-12-29T12:00:00.000Z",
    })!;
  const ids = (runs: ReadonlyArray<O8BotRun>) => runs.map(({ id }) => id);

  const asks = run("asks", "28T09:00:00.000", { status: "needs_you", runThreadId: chat });
  const all = [
    run("last-week", "20T09:00:00.000"),
    asks,
    run("newest", "29T09:00:00.000"),
    run("now", "29T11:00:00.000", { status: "running" }),
    run("older", "27T09:00:00.000"),
  ];
  const first = page(all);
  expect(ids(first.stuck)).toEqual(["asks"]);
  expect(ids(first.working)).toEqual(["now"]);
  expect(first.report).toMatchObject({ run: { id: "newest" }, text: "All of it" });
  expect(ids(first.earlier)).toEqual(["older"]);

  const answered = page(all, "2026-12-28T10:00:00.000Z");
  expect(ids(answered.stuck)).toEqual([]);
  expect(ids(answered.earlier)).toEqual(["asks", "older"]);

  const again = page([...all, run("again", "28T12:00:00.000", { runThreadId: chat })]);
  expect(ids(again.stuck)).toEqual([]);
});
