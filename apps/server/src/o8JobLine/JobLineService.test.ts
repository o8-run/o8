/* oxlint-disable oper8/no-mock-soup-in-tests -- the line decides from host, git and chat states no real run reaches on demand */
import { ProjectId, RunId, ThreadId } from "@oper8/contracts/baseSchemas";
import type { O8JobLine } from "@oper8/contracts/o8JobLine";
import { ProviderInstanceId } from "@oper8/contracts/providerInstance";
import { describe, expect, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../config.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ThreadLaunch from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as PullRequestService from "../pullRequest/PullRequestService.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as JobLine from "./JobLineService.ts";

const projectId = ProjectId.make("project-1");
const model = { instanceId: ProviderInstanceId.make("claude"), model: "haiku" };
const HOST = { host: "github.com", repository: "acme/scratch" };

interface Chat {
  status: string;
  activeRunId: RunId | null;
  latestRunCompletedAt: DateTime.Utc | null;
  lastError: string | null;
  deletedAt: DateTime.Utc | null;
  pullRequests: Array<object>;
}

interface Pull {
  state: "open" | "closed" | "merged";
  endedAt: string | null;
  mergeCommitSha?: string;
}

const makeWorld = () => ({
  chats: new Map<string, Chat>(),
  pulls: new Map<number, Pull>(),
  launched: [] as Array<{
    threadId: string;
    task: string;
    baseRef: string;
    runtimeMode: string;
    createdBy: string | undefined;
  }>,
  /** Merges the remote's main branch holds. */
  onMain: new Set<string>(),
  fetches: true,
  hostReads: true,
  /** Runs after a launch made its chat, before the line hears of it. */
  afterLaunch: Effect.void as Effect.Effect<void>,
});
type World = ReturnType<typeof makeWorld>;

const dependencies = (world: World) =>
  Layer.mergeAll(
    Layer.mock(Orchestrator.OrchestratorV2)({ streamDomainEvents: Stream.never }),
    ServerSettings.layerTest(),
    Layer.mock(ProjectService.ProjectService)({
      getById: () => Effect.succeedSome({ workspaceRoot: "/work/scratch" } as never),
    }),
    Layer.mock(ProviderRegistry.ProviderRegistry)({ getProviders: Effect.succeed([]) }),
    Layer.mock(ThreadManagement.ThreadManagementService)({
      getThreadShell: (threadId) =>
        Effect.sync(() => {
          const chat = world.chats.get(threadId);
          return chat === undefined
            ? null
            : ({
                id: threadId,
                projectId,
                title: "A chat",
                branch: `branch-${threadId}`,
                pendingRuntimeRequest: null,
                pendingBackgroundTasks: [],
                ...chat,
              } as never);
        }),
    }),
    Layer.mock(ThreadLaunch.ThreadLaunchService)({
      launch: (input) =>
        Effect.gen(function* () {
          const threadId = input.threadId!;
          const strategy = input.workspaceStrategy;
          world.launched.push({
            threadId,
            task: input.initialMessage?.text.split("\n", 1)[0] ?? "",
            baseRef: strategy.type === "worktree" ? strategy.baseRef : strategy.type,
            runtimeMode: input.runtimeMode,
            createdBy: input.createdBy,
          });
          world.chats.set(threadId, working());
          yield* world.afterLaunch;
          return { threadId } as never;
        }),
    }),
    Layer.mock(PullRequestService.PullRequestService)({
      pollsChecks: () => false,
      detail: ({ number }) =>
        Effect.suspend(() => {
          const pull = world.pulls.get(number)!;
          if (!world.hostReads) return Effect.fail({ detail: "offline" } as never);
          return Effect.succeed({
            state: pull.state,
            title: `Pull ${number}`,
            url: `https://github.com/acme/scratch/pull/${number}`,
            headBranch: `feature-${number}`,
            baseBranch: "main",
            mergedAt: pull.state === "merged" ? pull.endedAt : null,
            closedAt: pull.endedAt,
            ...(pull.mergeCommitSha === undefined ? {} : { mergeCommitSha: pull.mergeCommitSha }),
          } as never);
        }),
    }),
    Layer.mock(GitVcsDriver.GitVcsDriver)({
      resolvePrimaryRemoteName: () => Effect.succeed("origin"),
      resolveDefaultBranchName: () => Effect.succeed("main"),
      fetchWorktreeBaseCommit: ({ refName }) =>
        Effect.sync(() => (world.fetches ? { commitSha: "tip", remoteRefName: refName } : null)),
      execute: ({ args }) =>
        Effect.sync(() => ({ exitCode: world.onMain.has(args[2]!) ? 0 : 1, stdout: "" }) as never),
    }),
    ServerConfig.layerTest(process.cwd(), { prefix: "o8-job-line-test-" }),
  ).pipe(Layer.provideMerge(NodeServices.layer));

const working = (): Chat => ({
  status: "running",
  activeRunId: RunId.make("run"),
  latestRunCompletedAt: null,
  lastError: null,
  deletedAt: null,
  pullRequests: [],
});

/** One life of the app. The state folder outlives it. */
const appRun = <A, E>(use: (line: JobLine.JobLineService["Service"]) => Effect.Effect<A, E>) =>
  JobLine.JobLineService.pipe(Effect.flatMap(use), Effect.provide(JobLine.layer));

const endTurn = Effect.fnUntraced(function* (world: World, at: number, status = "completed") {
  const chat = world.chats.get(world.launched[at]!.threadId)!;
  chat.status = status;
  chat.activeRunId = null;
  chat.latestRunCompletedAt = yield* DateTime.now;
});

/** The chat of job `at` opens pull request `number`, and its turn ends. */
const openPull = Effect.fnUntraced(function* (world: World, at: number, number: number) {
  world.pulls.set(number, { state: "open", endedAt: null });
  world.chats
    .get(world.launched[at]!.threadId)!
    .pullRequests.push({ ...HOST, number, source: "created" });
  yield* endTurn(world, at);
});

const endPull = Effect.fnUntraced(function* (
  world: World,
  number: number,
  state: "merged" | "closed",
) {
  const endedAt = DateTime.formatIso(yield* DateTime.now);
  const mergeCommitSha = `merge-${number}`;
  world.pulls.set(number, { state, endedAt, ...(state === "merged" ? { mergeCommitSha } : {}) });
  if (state === "merged") world.onMain.add(mergeCommitSha);
});

const tasks = (...names: ReadonlyArray<string>) => ({
  projectId,
  jobs: names.map((task) => ({ task, model })),
});
const statuses = (line: O8JobLine) => line.jobs.map((job) => job.status);
const names = (world: World) => world.launched.map((launch) => launch.task);

describe("JobLineService", () => {
  it.effect("starts each job once the one before it merged, from the branch it merged into", () => {
    const world = makeWorld();
    return appRun((line) =>
      Effect.gen(function* () {
        yield* line.add(tasks("one", "two", "three"));
        yield* line.check;
        expect(names(world)).toEqual(["one"]);
        yield* openPull(world, 0, 1);
        yield* line.check;
        expect((yield* line.lineOf(projectId)).jobs[0]!.doing).toBe("pull-request-open");
        expect(names(world)).toEqual(["one"]);

        yield* endPull(world, 1, "merged");
        // The host says merged, but the branch does not have it yet.
        world.onMain.clear();
        yield* line.check;
        expect(statuses(yield* line.lineOf(projectId))).toEqual(["merged", "starting", "waiting"]);
        expect(names(world)).toEqual(["one"]);
        world.onMain.add("merge-1");
        yield* line.check;
        expect(world.launched.at(-1)).toMatchObject({ task: "two", baseRef: "origin/main" });

        yield* openPull(world, 1, 2);
        yield* endPull(world, 2, "merged");
        yield* line.check;
        expect(names(world)).toEqual(["one", "two", "three"]);
      }),
    ).pipe(Effect.provide(dependencies(world)));
  });

  it.effect("stops at a pull request closed without merging until the owner chooses", () => {
    const world = makeWorld();
    return appRun((line) =>
      Effect.gen(function* () {
        yield* line.add(tasks("one", "two", "three"));
        yield* line.check;
        yield* openPull(world, 0, 1);
        yield* endPull(world, 1, "closed");
        yield* line.check;
        const [first] = (yield* line.lineOf(projectId)).jobs;
        expect(first).toMatchObject({ status: "stopped", stopped: { reason: "closed" } });
        yield* TestClock.adjust("1 hour");
        yield* line.check;
        expect(names(world)).toEqual(["one"]);

        // A pause outlasts every other choice, until the owner carries on.
        yield* line.steer({ projectId, move: { type: "pause" } });
        yield* line.steer({ projectId, move: { type: "retry", jobId: first!.id } });
        yield* line.check;
        expect(names(world)).toEqual(["one"]);
        yield* line.steer({ projectId, move: { type: "resume" } });
        yield* line.check;
        expect(names(world)).toEqual(["one", "one"]);
        expect(world.launched[1]!.threadId).not.toBe(world.launched[0]!.threadId);

        yield* openPull(world, 1, 2);
        yield* endPull(world, 2, "closed");
        yield* line.check;
        yield* line.steer({ projectId, move: { type: "pause" } });
        yield* line.steer({ projectId, move: { type: "skip", jobId: first!.id } });
        yield* line.check;
        expect(names(world)).toEqual(["one", "one"]);
        yield* line.steer({ projectId, move: { type: "resume" } });
        yield* line.check;
        expect(statuses(yield* line.lineOf(projectId))).toEqual(["skipped", "running", "waiting"]);
        expect(names(world)).toEqual(["one", "one", "two"]);
      }),
    ).pipe(Effect.provide(dependencies(world)));
  });

  it.effect.each([
    { status: "completed", reason: "no-pull-request", detail: null },
    { status: "failed", reason: "agent-failed", detail: "Out of credit" },
    { status: "interrupted", reason: "agent-stopped", detail: null },
  ])("stops when a chat ends $status with no pull request", ({ status, reason, detail }) => {
    const world = makeWorld();
    return appRun((line) =>
      Effect.gen(function* () {
        yield* line.add(tasks("one", "two"));
        yield* line.check;
        world.chats.get(world.launched[0]!.threadId)!.lastError = detail;
        yield* endTurn(world, 0, status);
        yield* line.check;
        // Its pull request may still be on its way into the chat.
        expect((yield* line.lineOf(projectId)).jobs[0]!.status).toBe("running");
        yield* TestClock.adjust("1 minute");
        yield* line.check;
        expect((yield* line.lineOf(projectId)).jobs[0]).toMatchObject({
          status: "stopped",
          stopped: { reason, detail },
        });
        expect(names(world)).toEqual(["one"]);

        // The owner goes on in the same chat, and the line picks it up.
        yield* openPull(world, 0, 1);
        yield* endPull(world, 1, "merged");
        yield* line.check;
        expect(names(world)).toEqual(["one", "two"]);
      }),
    ).pipe(Effect.provide(dependencies(world)));
  });

  it.effect("starts nothing while paused, and never decides from a host it cannot read", () => {
    const world = makeWorld();
    return appRun((line) =>
      Effect.gen(function* () {
        yield* line.add(tasks("one", "two"));
        yield* line.check;
        yield* openPull(world, 0, 1);
        yield* endPull(world, 1, "merged");
        world.hostReads = false;
        yield* TestClock.adjust("1 hour");
        yield* line.check;
        expect((yield* line.lineOf(projectId)).jobs[0]).toMatchObject({
          status: "running",
          doing: "unreadable",
        });
        world.hostReads = true;
        yield* line.steer({ projectId, move: { type: "pause" } });
        yield* line.check;
        expect(statuses(yield* line.lineOf(projectId))).toEqual(["merged", "waiting"]);
        expect(names(world)).toEqual(["one"]);
        yield* line.steer({ projectId, move: { type: "resume" } });
        yield* line.check;
        expect(names(world)).toEqual(["one", "two"]);

        // Nor does an agent get past it by adding to a line that has run out.
        yield* openPull(world, 1, 2);
        yield* endPull(world, 2, "merged");
        yield* line.steer({ projectId, move: { type: "pause" } });
        yield* line.check;
        yield* line.add(tasks("three"), { type: "agent", runtimeMode: "full-access" });
        yield* line.check;
        expect(names(world)).toEqual(["one", "two"]);
      }),
    ).pipe(Effect.provide(dependencies(world)));
  });

  it.effect("says why after ten starts without the newest code, and starts nothing", () => {
    const world = makeWorld();
    world.fetches = false;
    return appRun((line) =>
      Effect.gen(function* () {
        yield* line.add(tasks("one"));
        yield* Effect.forEach(Array.from({ length: 10 }), () => line.check, { discard: true });
        expect((yield* line.lineOf(projectId)).jobs[0]).toMatchObject({
          status: "stopped",
          stopped: {
            reason: "could-not-start",
            detail: "The newest main could not be fetched from origin.",
          },
        });
        expect(world.launched).toEqual([]);
      }),
    ).pipe(Effect.provide(dependencies(world)));
  });

  it.effect("goes on after a restart, without a second chat for a job cut off mid-start", () => {
    const world = makeWorld();
    return Effect.gen(function* () {
      const launched = yield* Deferred.make<void>();
      world.afterLaunch = Deferred.succeed(launched, undefined).pipe(Effect.andThen(Effect.never));
      yield* appRun((line) =>
        line.add(tasks("one", "two")).pipe(Effect.andThen(Deferred.await(launched))),
      );
      world.afterLaunch = Effect.void;
      yield* openPull(world, 0, 1);
      yield* appRun((line) =>
        Effect.gen(function* () {
          yield* line.check;
          expect(statuses(yield* line.lineOf(projectId))).toEqual(["running", "waiting"]);
          expect(names(world)).toEqual(["one"]);
        }),
      );
      // It merges while the app is closed.
      yield* endPull(world, 1, "merged");
      yield* appRun((line) => line.check);
      yield* appRun((line) => line.check);
      expect(names(world)).toEqual(["one", "two"]);
    }).pipe(Effect.provide(dependencies(world)));
  });

  it.effect("waits for a chat that is already open, and holds an agent's jobs to its mode", () => {
    const world = makeWorld();
    const open = ThreadId.make("open-chat");
    world.chats.set(open, working());
    return appRun((line) =>
      Effect.gen(function* () {
        yield* line.add(
          { ...tasks("next"), after: { threadId: open } },
          { type: "agent", runtimeMode: "approval-required" },
        );
        yield* line.check;
        expect(statuses(yield* line.lineOf(projectId))).toEqual(["running", "waiting"]);
        expect(names(world)).toEqual([]);
        world.pulls.set(5, { state: "open", endedAt: null });
        Object.assign(world.chats.get(open)!, {
          status: "completed",
          activeRunId: null,
          pullRequests: [{ ...HOST, number: 5, source: "created" }],
        });
        yield* endPull(world, 5, "merged");
        yield* line.check;
        expect(world.launched).toMatchObject([{ task: "next", runtimeMode: "approval-required" }]);
      }),
    ).pipe(Effect.provide(dependencies(world)));
  });

  it.effect("does not pass an agent's rewrite of the owner's job off as the owner's words", () => {
    const world = makeWorld();
    return appRun((line) =>
      Effect.gen(function* () {
        yield* line.steer({ projectId, move: { type: "pause" } });
        const [job] = (yield* line.add(tasks("mine"))).jobs;
        yield* line.change(
          { projectId, jobId: job!.id, task: "theirs" },
          { type: "agent", runtimeMode: "full-access" },
        );
        yield* line.steer({ projectId, move: { type: "resume" } });
        yield* line.check;
        expect(world.launched).toMatchObject([{ task: "theirs", createdBy: "agent" }]);
      }),
    ).pipe(Effect.provide(dependencies(world)));
  });
});
