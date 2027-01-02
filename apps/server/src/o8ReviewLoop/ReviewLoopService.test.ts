/* oxlint-disable oper8/no-mock-soup-in-tests -- oper8 review loop unit test harness */
import { ProjectId, ThreadId } from "@oper8/contracts/baseSchemas";
import type { O8ReviewLoop, O8ReviewLoopFollowInput } from "@oper8/contracts/o8ReviewLoop";
import type { OrchestrationV2DomainEvent } from "@oper8/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@oper8/contracts/providerInstance";
import {
  type PullRequestActionInput,
  type PullRequestMergeQueueEntry,
  PullRequestOperationError,
  type PullRequestRefreshEvent,
} from "@oper8/contracts/pullRequest";
import type { ServerProvider } from "@oper8/contracts/server";
import { describe, expect, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../config.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ThreadLaunch from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as PullRequestService from "../pullRequest/PullRequestService.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as SourceControlProviderRegistry from "../sourceControl/SourceControlProviderRegistry.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as CombinedTest from "./CombinedTest.ts";
import { followReviews } from "./followReviews.ts";
import * as ReviewLoop from "./ReviewLoopService.ts";
import * as ReviewPictures from "./ReviewPictures.ts";

const projectId = ProjectId.make("project-1");
const authorId = ThreadId.make("thread-author");
const loopId = "github.com/o8-run/scratch#7";

const providers = [
  {
    instanceId: ProviderInstanceId.make("claude"),
    driver: ProviderDriverKind.make("claudeAgent"),
    enabled: true,
    installed: true,
    status: "ready",
    auth: { status: "authenticated" },
    models: [
      { slug: "claude-opus-5-5", name: "Opus", isCustom: false, isDefault: true },
      { slug: "claude-sonnet-5-5", name: "Sonnet", isCustom: false },
    ],
  },
  {
    instanceId: ProviderInstanceId.make("codex"),
    driver: ProviderDriverKind.make("codex"),
    enabled: true,
    installed: true,
    status: "ready",
    auth: { status: "authenticated" },
    models: [{ slug: "gpt-6", name: "GPT", isCustom: false, isDefault: true }],
  },
] as unknown as ReadonlyArray<ServerProvider>;

// it.effect's clock stands at 0, so the switch goes on at the epoch.
const SWITCHED_ON = "1970-01-01T00:00:00.000Z";
const AFTER_SWITCH = "1970-01-01T00:00:00.001Z";
const BEFORE_SWITCH = "1969-12-31T23:59:59.999Z";

const finding = { severity: "major", title: "Off by one", detail: "Loop skips the last item." };

interface World {
  head: string;
  state: "open" | "merged";
  /** What the host says of a merge it does in its own time; without it, it merges at once. */
  queue?: {
    autoMergeEnabled: boolean;
    mergeQueue?: PullRequestMergeQueueEntry;
    mergeQueueRemoval?: { reason: string };
  };
  /** The copy of the project its code comes from, and who opened it. The owner is "owner". */
  from: string;
  by: string;
  /** The branch it goes into. */
  into: string;
  checks: ReadonlyArray<{ readonly name: string; readonly status: string }>;
  mergeability: "mergeable" | "conflicting";
  /** The chat the author's chat grew out of, when that is another one. */
  startedIn?: string;
  /** The author's chat. */
  readonly messages: Array<unknown>;
  /** The rule files on the branch the pull request goes into. */
  readonly rules: Record<string, string>;
  /** Package files the pull request changes, as it leaves them. */
  manifests: Record<string, string>;
  /** Files the pull request changes. */
  touched: ReadonlyArray<string>;
  /** What Git says of the changed page files at each commit. */
  looks: Record<string, string>;
  /** The turns the loop stopped. */
  readonly stopped: Array<string>;
  /** The newest commit of the branch the pull request goes into. */
  base: string;
  /** What each run of the project's own test comes to, and the pairs it ran on. */
  readonly tests: Array<
    Effect.Effect<{
      readonly outcome: "passed" | "failed" | "conflict";
      readonly breaks?: ReadonlyArray<{ readonly what: string; readonly noticed: boolean | null }>;
    }>
  >;
  readonly tested: Array<string>;
  /** The mistakes made on purpose in each of those runs. */
  readonly broken: Array<ReadonlyArray<string>>;
  readonly reviews: Array<unknown>;
  readonly fixes: Array<{
    readonly output: unknown;
    readonly push?: string;
    readonly host?: Partial<Pick<World, "checks" | "mergeability">>;
  }>;
  readonly sent: Array<{ readonly threadId: string; readonly text: string }>;
  readonly launched: Array<{
    readonly model: string;
    readonly text: string;
    readonly runtimeMode: string;
  }>;
  readonly actions: Array<PullRequestActionInput>;
  /** What was changed about pull requests outside the loop. */
  readonly refreshes?: Queue.Queue<PullRequestRefreshEvent>;
  readonly settlementTransitions: Array<{
    readonly threadId: string;
    readonly state: "settled" | "unsettled";
  }>;
  readonly settledThreads: Set<string>;
  /** What the projection holds for threads with pull requests. */
  threads: ReadonlyArray<unknown>;
  /** What the model says about findings that may repeat. */
  repeats: string;
  readonly linked: Array<unknown>;
  /** Git commands that write, with what they were given. */
  readonly written: Array<{ readonly args: ReadonlyArray<string>; readonly stdin?: unknown }>;
}

const makeWorld = (overrides: Partial<World> = {}): World => ({
  head: "aaaaaaa1",
  state: "open",
  from: "o8-run/scratch",
  by: "owner",
  into: "main",
  checks: [{ name: "tests", status: "success" }],
  mergeability: "mergeable",
  messages: [],
  rules: {},
  manifests: {},
  touched: ["src/totals.ts"],
  looks: {},
  stopped: [],
  base: "base0001",
  tests: [],
  tested: [],
  broken: [],
  reviews: [],
  fixes: [],
  sent: [],
  launched: [],
  actions: [],
  settlementTransitions: [],
  settledThreads: new Set(),
  threads: [],
  repeats: "NONE",
  linked: [],
  written: [],
  ...overrides,
});

/** Scripted in place of a review: the provider could not finish the turn. */
const FAILS = "fails";
const NEVER_ENDS = "never ends";

const fakeRun = (id: string, output: unknown) =>
  output === FAILS
    ? { id, status: "failed", outputSchema: {} }
    : { id, status: "completed", outputSchema: {}, output: { value: output } };

const testConfig = ServerConfig.layerTest(process.cwd(), {
  prefix: "o8-review-loop-test-",
}).pipe(Layer.provide(NodeServices.layer));

const testLayer = (
  world: World,
  events: Queue.Queue<OrchestrationV2DomainEvent>,
  config: Layer.Layer<ServerConfig.ServerConfig, Layer.Error<typeof testConfig>> = testConfig,
) => {
  const outputs = new Map<string, unknown>();
  const next = <A>(list: Array<A>, what: string) => {
    const value = list.shift();
    if (value === undefined) throw new Error(`No scripted ${what} left`);
    return value;
  };
  return ReviewLoop.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.mock(Orchestrator.OrchestratorV2)({
          streamDomainEvents: Stream.fromQueue(events),
          dispatch: (command) =>
            Effect.sync(() => {
              world.linked.push(command);
              return { sequence: world.linked.length } as never;
            }),
        }),
        ServerSettings.layerTest(),
        Layer.mock(TextGeneration.TextGeneration)({
          generateTranscriptionPostProcessing: () =>
            Effect.sync(() => ({ transcription: world.repeats }) as never),
        }),
        Layer.mock(SourceControlProviderRegistry.SourceControlProviderRegistry)({
          resolve: () =>
            Effect.succeed({
              listChangeRequests: () => Effect.succeed([]),
              createChangeRequest: () =>
                Effect.succeed({
                  number: 8,
                  url: "https://github.com/o8-run/scratch/pull/8",
                }),
            } as never),
        }),
        Layer.mock(ThreadManagement.ThreadManagementService)({
          getThreadShell: (threadId) =>
            Effect.sync(
              () =>
                ({
                  id: threadId,
                  projectId,
                  deletedAt: null,
                  archivedAt: null,
                  pinnedAt: null,
                  settledOverride: world.settledThreads.has(threadId) ? "settled" : null,
                  modelSelection: {
                    instanceId: ProviderInstanceId.make("claude"),
                    model: "claude-opus-5-5",
                  },
                  runtimeMode: "full-access",
                  lineage: { rootThreadId: world.startedIn ?? threadId },
                }) as never,
            ),
          closeThread: (input) =>
            Effect.sync(() => {
              expect(input.action).toBe("settle");
              world.settledThreads.add(input.threadId);
              world.settlementTransitions.push({ threadId: input.threadId, state: "settled" });
              return { sequence: world.settlementTransitions.length } as never;
            }),
          sendToThread: (input) =>
            Effect.sync(() => {
              if (world.settledThreads.delete(input.threadId)) {
                world.settlementTransitions.push({ threadId: input.threadId, state: "unsettled" });
              }
              world.sent.push({ threadId: input.threadId, text: input.text });
              const runId = `run:${input.commandId}`;
              if (input.threadId === authorId) {
                const fix = next(world.fixes, "fix");
                if (fix.push !== undefined) world.head = fix.push;
                Object.assign(world, fix.host);
                outputs.set(runId, fix.output);
              } else {
                outputs.set(runId, next(world.reviews, "review"));
              }
              return { run: { id: runId } } as never;
            }),
          interruptThread: (input) =>
            Effect.sync(() => {
              world.stopped.push(input.runId ?? "");
              return { type: "no_active_run" } as const;
            }),
          waitForThread: (input) =>
            outputs.get(input.runId ?? "") === NEVER_ENDS
              ? Effect.never
              : Effect.succeed({
                  threadId: input.threadId,
                  timedOut: false,
                  run: fakeRun(input.runId ?? "", outputs.get(input.runId ?? "")) as never,
                }),
        }),
        Layer.mock(ThreadLaunch.ThreadLaunchService)({
          launch: (input) =>
            Effect.sync(() => {
              const runId = `run:${input.commandId}`;
              world.launched.push({
                model: input.modelSelection.model,
                text: input.initialMessage?.text ?? "",
                runtimeMode: input.runtimeMode,
              });
              outputs.set(runId, next(world.reviews, "review"));
              return {
                threadId: input.threadId!,
                resumed: false,
                projection: {
                  runs: [{ id: runId, userMessageId: input.initialMessage?.messageId }],
                },
              } as never;
            }),
        }),
        Layer.mock(PullRequestService.PullRequestService)({
          pollsChecks: () => false,
          subscribeRefreshEvents:
            world.refreshes === undefined ? Stream.never : Stream.fromQueue(world.refreshes),
          detail: () =>
            Effect.sync(
              () =>
                ({
                  state: world.state,
                  repository: "o8-run/scratch",
                  headRepositoryNameWithOwner: world.from,
                  author: { login: world.by },
                  viewer: "owner",
                  ...world.queue,
                  title: "Add totals",
                  url: "https://github.com/o8-run/scratch/pull/7",
                  headSha: world.head,
                  isDraft: false,
                  mergeability: world.mergeability,
                  checks: world.checks,
                  baseBranch: world.into,
                  workspaceRoot: "/work/scratch",
                  additions: 17,
                  deletions: 1,
                  changedFiles: 2,
                }) as never,
            ),
          runAction: (input) =>
            Effect.suspend(() => {
              world.actions.push(input);
              if (input.expectedHeadSha !== undefined && input.expectedHeadSha !== world.head)
                return Effect.fail(
                  new PullRequestOperationError({
                    operation: "merge",
                    detail: `The head is now ${world.head}, not ${input.expectedHeadSha}.`,
                  }),
                );
              if (input.action === "merge" && world.queue === undefined) world.state = "merged";
              return Effect.succeed({ state: world.state } as never);
            }),
        }),
        Layer.mock(CombinedTest.CombinedTest)({
          run: ({ baseSha, headSha, breaks }) =>
            Effect.suspend(() => {
              world.tested.push(`${headSha} on ${baseSha}`);
              world.broken.push(breaks.map(({ what }) => what));
              return next(world.tests, "test");
            }),
          sweep: Effect.void,
        }),
        Layer.mock(ReviewPictures.ReviewPictures)({
          open: () =>
            Effect.succeed({ before: "/tmp/before", after: "/tmp/after", shots: "/tmp/shots" }),
          keep: ({ headSha, pictures }) =>
            Effect.succeed(
              pictures.map(({ shows }) => ({
                shows,
                before: null,
                after: { path: `/kept/${headSha}.png`, width: 1280, height: 800 },
              })),
            ),
          close: () => Effect.void,
          sweep: () => Effect.void,
        }),
        Layer.mock(ProviderRegistry.ProviderRegistry)({ getProviders: Effect.succeed(providers) }),
        Layer.mock(ProjectionStore.ProjectionStoreV2)({
          getThreadsWithPullRequests: () => Effect.sync(() => world.threads as never),
          getThreadRecords: () => Effect.sync(() => ({ messages: world.messages }) as never),
        }),
        Layer.mock(GitVcsDriver.GitVcsDriver)({
          execute: ({ args, stdin }) =>
            Effect.sync(() => {
              const write = (answer: string) => () => {
                world.written.push({ args, stdin });
                return answer;
              };
              const answers: Record<string, () => string | undefined> = {
                fetch: () => "",
                "ls-tree": () =>
                  Object.keys(world.rules)
                    .map((file) => `100644 blob 1111\t${file}\0`)
                    .join(""),
                "hash-object": write("2222\n"),
                mktree: write("3333\n"),
                "commit-tree": write("rule0001\n"),
                push: write(""),
                "rev-parse": () =>
                  args.at(-1) === "refs/remotes/origin/main" ? `${world.base}\n` : undefined,
                "merge-base": () => "base0001\n",
                diff: () =>
                  args.includes("--name-status")
                    ? world.touched.map((file) => `M\0${file}\0`).join("")
                    : args.includes("--raw")
                      ? (world.looks[args[args.indexOf("--") - 1]!] ?? "")
                      : args.some((arg) => arg.startsWith("-G"))
                        ? ""
                        : Object.keys(world.manifests).join("\0"),
                show: () => {
                  const [commit, file] = args[1]!.split(":") as [string, string];
                  return (
                    /^(base0001|refs\/remotes\/origin\/main)$/.test(commit)
                      ? world.rules
                      : world.manifests
                  )[file];
                },
              };
              const found = answers[args[0]!]?.();
              return { exitCode: found === undefined ? 1 : 0, stdout: found ?? "" } as never;
            }),
        }),
        config,
      ),
    ),
    Layer.provide(NodeServices.layer),
  );
};

const threadWith = (
  linkedAt: string,
  number = 7,
  project = projectId,
  snapshot: { readonly state: string; readonly title: string } | null = {
    state: "open",
    title: "Add totals",
  },
) => ({
  id: authorId,
  projectId: project,
  pullRequests: [
    {
      host: "github.com",
      repository: "o8-run/scratch",
      number,
      url: `https://github.com/o8-run/scratch/pull/${number}`,
      source: "created",
      linkedAt,
      snapshot,
      stack: null,
    },
  ],
});

const syncedEvent = (linkedAt: string, number = 7, project = projectId) =>
  ({
    type: "thread.pull-request-synced",
    threadId: authorId,
    payload: threadWith(linkedAt, number, project),
  }) as unknown as OrchestrationV2DomainEvent;

const said = (
  text: string,
  at: string,
  from: { readonly createdBy: string; readonly creationSource: string } = {
    createdBy: "user",
    creationSource: "web",
  },
) => ({
  id: `message:${at}`,
  role: "user",
  text,
  attachments: [],
  createdAt: DateTime.makeUnsafe(at),
  ...from,
});

/** The first state in which the loop matches, drained from the service's own stream. */
const loopWhen = (
  service: ReviewLoop.ReviewLoopService["Service"],
  matches: (loop: O8ReviewLoop) => boolean,
) =>
  service.subscribe.pipe(
    Stream.map((state) => state.loops.find((loop) => loop.id === loopId)),
    Stream.filter((loop): loop is O8ReviewLoop => loop !== undefined && matches(loop)),
    Stream.runHead,
    Effect.map(Option.getOrThrow),
  );

const run = <A, E>(
  world: World,
  body: (
    service: ReviewLoop.ReviewLoopService["Service"],
    events: Queue.Queue<OrchestrationV2DomainEvent>,
  ) => Effect.Effect<A, E>,
) =>
  Effect.gen(function* () {
    const events = yield* Queue.unbounded<OrchestrationV2DomainEvent>();
    return yield* Effect.gen(function* () {
      const service = yield* ReviewLoop.ReviewLoopService;
      return yield* body(service, events);
    }).pipe(Effect.provide(testLayer(world, events)));
  });

describe("ReviewLoopService", () => {
  it.effect(
    "reviews, sends findings back, re-reviews the push and merges the approved commit",
    () => {
      const world = makeWorld({
        reviews: [
          { verdict: "changes", summary: "One bug", findings: [finding] },
          { verdict: "pass", summary: "Fixed", findings: [] },
        ],
        fixes: [
          {
            output: { fixes: [{ findingId: "r1-1", outcome: "fixed", how: "Use <= length" }] },
            push: "bbbbbbb2",
          },
        ],
      });
      return run(world, (service, events) =>
        Effect.gen(function* () {
          const settings = yield* service.setProject({ projectId, enabled: true });
          expect(settings.enabledAt).toBe(SWITCHED_ON);
          yield* Queue.offer(events, syncedEvent(AFTER_SWITCH));

          const ready = yield* loopWhen(service, (loop) => loop.status === "awaiting-approval");
          expect(ready.readyReason).toBe("passed");
          expect(ready.headSha).toBe("bbbbbbb2");
          expect(ready.rounds.map((round) => round.reviewedSha)).toEqual(["aaaaaaa1", "bbbbbbb2"]);
          expect(ready.rounds[0]?.fixes).toEqual([
            { findingId: "r1-1", outcome: "fixed", how: "Use <= length" },
          ]);
          // The reviewer runs on a provider other than the author's.
          expect(world.launched[0]?.model).toBe("gpt-6");
          expect(world.sent[0]).toMatchObject({ threadId: authorId });
          expect(world.sent[0]?.text).toContain("[r1-1] major: Off by one");
          expect(world.sent[1]?.text).toContain("Use <= length");

          const stale = yield* Effect.flip(service.approve({ loopId, headSha: "aaaaaaa1" }));
          expect(stale.message).toContain("out of date");
          expect(world.actions).toEqual([]);

          const merged = yield* service.approve({ loopId, headSha: "bbbbbbb2" });
          expect(merged.status).toBe("merged");
          expect(world.actions).toMatchObject([{ action: "merge", expectedHeadSha: "bbbbbbb2" }]);
          expect(ready.reviewerThreadId).not.toBeNull();
          expect(world.settledThreads.has(ready.reviewerThreadId!)).toBe(true);
          expect(world.settlementTransitions).toEqual([
            { threadId: ready.reviewerThreadId, state: "settled" },
            { threadId: ready.reviewerThreadId, state: "unsettled" },
            { threadId: ready.reviewerThreadId, state: "settled" },
          ]);
        }),
      );
    },
  );

  it.effect("gives the review to another model when the one it picked cannot finish", () => {
    const world = makeWorld({
      reviews: [
        FAILS,
        { verdict: "changes", summary: "One bug", findings: [finding] },
        { verdict: "pass", summary: "Fixed", findings: [] },
        FAILS,
      ],
      fixes: [{ output: { fixes: [] }, push: "bbbbbbb2" }],
    });
    return run(world, (service, events) =>
      Effect.gen(function* () {
        yield* service.setProject({ projectId, enabled: true });
        yield* Queue.offer(events, syncedEvent(AFTER_SWITCH));

        const ready = yield* loopWhen(service, (loop) => loop.status === "awaiting-approval");
        expect(world.launched.map(({ model }) => model)).toEqual(["gpt-6", "claude-sonnet-5-5"]);
        expect(ready.reviewerModel?.model).toBe("claude-sonnet-5-5");
        expect(ready.rounds).toHaveLength(2);
        // The next round goes to the reviewer that worked.
        expect(world.sent.at(-1)?.threadId).toBe(ready.reviewerThreadId);

        // With nobody left to ask, it stops and says so.
        world.fixes.push({ output: { fixes: [] }, push: "ccccccc3" });
        yield* service.sendBack({ loopId });
        const stopped = yield* loopWhen(service, (loop) => loop.status === "failed");
        expect(stopped.error).toBe("The reviewer's turn failed.");

        // Put away, it stays away until it runs again; then the wait starts over as well.
        const away = yield* service.putAway({ loopId });
        expect(away).toEqual({ ...stopped, putAway: true });
        yield* TestClock.adjust("1 minute");
        world.reviews.push(FAILS);
        yield* service.sendBack({ loopId });
        const again = yield* loopWhen(
          service,
          (loop) => loop.status === "failed" && loop.statusSince !== stopped.statusSince,
        );
        expect(again.putAway).toBe(false);

        // Merged by hand, a stopped review ends as soon as the host says so.
        yield* Queue.offer(events, {
          ...syncedEvent(AFTER_SWITCH),
          payload: threadWith(AFTER_SWITCH, 7, projectId, { state: "merged", title: "Add totals" }),
        } as unknown as OrchestrationV2DomainEvent);
        yield* loopWhen(service, (loop) => loop.status === "merged");
      }),
    );
  });

  it.effect("does not merge a commit pushed after the review, and reviews it instead", () => {
    const world = makeWorld({
      reviews: [
        { verdict: "pass", summary: "Good", findings: [] },
        { verdict: "pass", summary: "Still good", findings: [] },
      ],
    });
    return run(world, (service, events) =>
      Effect.gen(function* () {
        yield* service.setProject({ projectId, enabled: true });
        yield* Queue.offer(events, syncedEvent(SWITCHED_ON));
        yield* loopWhen(service, (loop) => loop.status === "awaiting-approval");

        world.head = "ccccccc3";
        const after = yield* service.approve({ loopId, headSha: "aaaaaaa1" });
        expect(after.status).toBe("reviewing");
        expect(world.actions).toEqual([]);

        const back = yield* loopWhen(
          service,
          (loop) => loop.status === "awaiting-approval" && loop.headSha === "ccccccc3",
        );
        expect(back.rounds).toHaveLength(2);
      }),
    );
  });

  it.effect("asks for a conflict and a failed check in the same push as the findings", () => {
    const world = makeWorld({
      checks: [{ name: "web tests", status: "failure" }],
      mergeability: "conflicting",
      reviews: [
        { verdict: "changes", summary: "One bug", findings: [finding] },
        { verdict: "pass", summary: "Fixed", findings: [] },
      ],
      fixes: [
        {
          output: { fixes: [{ findingId: "r1-1", outcome: "fixed", how: "Counts the last one" }] },
          push: "bbbbbbb2",
          host: { checks: [{ name: "web tests", status: "success" }], mergeability: "mergeable" },
        },
      ],
    });
    return run(world, (service, events) =>
      Effect.gen(function* () {
        yield* service.setProject({ projectId, enabled: true, autoMerge: true });
        yield* Queue.offer(events, syncedEvent(SWITCHED_ON));
        const merged = yield* loopWhen(service, (loop) => loop.status === "merged");
        expect(world.sent[0]?.text).toContain("It also conflicts with `main`.");
        expect(world.sent[0]?.text).toContain("These checks also failed: web tests.");
        // One trip to the author, where the conflict and the check each took their own before.
        expect(merged.repairs).toBeUndefined();
        expect(merged.rounds).toHaveLength(2);
      }),
    );
  });

  it.effect(
    "has the reviewer judge a declined finding, and asks the owner only if both insist",
    () => {
      const changes = { verdict: "changes", summary: "One bug", findings: [finding] };
      const decline = (round: number) => ({
        output: {
          fixes: [
            { findingId: `r${round}-1`, outcome: "declined", how: "The list ends with a total" },
          ],
        },
      });
      const world = makeWorld({
        reviews: [changes, changes, changes, { verdict: "pass", summary: "Right", findings: [] }],
        fixes: [decline(1), decline(2), { output: { fixes: [] }, push: "bbbbbbb2" }, decline(3)],
      });
      return run(world, (service, events) =>
        Effect.gen(function* () {
          yield* service.setProject({ projectId, enabled: true });
          yield* Queue.offer(events, syncedEvent(SWITCHED_ON));
          const stuck = yield* loopWhen(service, (loop) => loop.status === "awaiting-approval");
          expect(stuck).toMatchObject({
            readyReason: "author-pushed-nothing",
            headSha: "aaaaaaa1",
          });
          expect(stuck.rounds.map(({ reviewedSha }) => reviewedSha)).toEqual([
            "aaaaaaa1",
            "aaaaaaa1",
          ]);
          expect(world.sent[1]?.text).toContain("pushed nothing");
          expect(world.sent[1]?.text).toContain("declined. The list ends with a total");

          // On a new commit the reviewer gives way to the reason, and nobody has to be asked.
          yield* service.sendBack({ loopId });
          const passed = yield* loopWhen(service, (loop) => loop.readyReason === "passed");
          expect(passed.rounds.map(({ reviewedSha }) => reviewedSha.slice(-1)).join("")).toBe(
            "1122",
          );
        }),
      );
    },
  );

  it.effect("stops at the round limit and hands the card to the owner", () => {
    const changes = { verdict: "changes", summary: "Still wrong", findings: [finding] };
    const world = makeWorld({
      reviews: [changes, changes],
      fixes: [{ output: { fixes: [] }, push: "ddddddd4" }],
    });
    return run(world, (service, events) =>
      Effect.gen(function* () {
        yield* service.setProject({ projectId, enabled: true, maxRounds: 2 });
        yield* Queue.offer(events, syncedEvent(SWITCHED_ON));
        const ready = yield* loopWhen(service, (loop) => loop.status === "awaiting-approval");
        expect(ready.readyReason).toBe("rounds-ran-out");
        expect(ready.rounds).toHaveLength(2);
      }),
    );
  });

  it.effect(
    "says when newer commits wait, and has the reviewer read them without its author",
    () => {
      const changes = { verdict: "changes", summary: "Still wrong", findings: [finding] };
      const world = makeWorld({
        reviews: [changes, { verdict: "pass", summary: "Fixed", findings: [] }],
      });
      return run(world, (service, events) =>
        Effect.gen(function* () {
          yield* service.setProject({ projectId, enabled: true, maxRounds: 1 });
          yield* Queue.offer(events, syncedEvent(SWITCHED_ON));
          const ready = yield* loopWhen(service, (loop) => loop.status === "awaiting-approval");
          expect(ready).toMatchObject({ readyReason: "rounds-ran-out", headSha: "aaaaaaa1" });
          expect(ready.newerSha).toBeUndefined();

          world.head = "ccccccc3";
          yield* TestClock.adjust("10 minutes");
          const moved = yield* loopWhen(service, (loop) => loop.newerSha !== undefined);
          // The owner waits since the review ended, not since the push.
          expect(moved).toEqual({ ...ready, newerSha: "ccccccc3" });

          const sent = world.sent.length;
          const again = yield* service.sendBack({ loopId, toReviewer: true });
          expect(again).toMatchObject({ status: "reviewing", newerSha: undefined });
          const passed = yield* loopWhen(service, (loop) => loop.readyReason === "passed");
          expect(passed.headSha).toBe("ccccccc3");
          expect(world.sent.slice(sent).map(({ threadId }) => threadId)).toEqual([
            ready.reviewerThreadId,
          ]);
        }),
      );
    },
  );

  it.effect(
    "leaves pull requests alone while the switch is off or linked before it went on",
    () => {
      const world = makeWorld({ reviews: [{ verdict: "pass", summary: "Good", findings: [] }] });
      const otherProject = ProjectId.make("project-2");
      return run(world, (service, events) =>
        Effect.gen(function* () {
          yield* service.setProject({ projectId: otherProject, enabled: true });
          yield* Queue.offer(events, syncedEvent("2100-01-01T00:00:00.000Z", 7));
          yield* Queue.offer(events, syncedEvent(BEFORE_SWITCH, 9, otherProject));
          // Events are handled in order, so once #8 has a loop the two before it were handled.
          yield* Queue.offer(events, syncedEvent(SWITCHED_ON, 8, otherProject));
          const state = yield* service.subscribe.pipe(
            Stream.filter((candidate) => candidate.loops.length > 0),
            Stream.runHead,
            Effect.map(Option.getOrThrow),
          );
          expect(state.loops.map((loop) => loop.number)).toEqual([8]);
        }),
      );
    },
  );

  it.effect("starts when the host's first read of a new link reports it open", () => {
    const world = makeWorld({ reviews: [{ verdict: "pass", summary: "Good", findings: [] }] });
    return run(world, (service, events) =>
      Effect.gen(function* () {
        yield* service.setProject({ projectId, enabled: true });
        // A link is created before the host is read, so it has no state yet.
        yield* Queue.offer(events, {
          type: "thread.pull-request-synced",
          threadId: authorId,
          payload: threadWith(AFTER_SWITCH, 7, projectId, null),
        } as unknown as OrchestrationV2DomainEvent);
        world.threads = [threadWith(AFTER_SWITCH)];
        yield* Queue.offer(events, {
          type: "thread.pull-request-link-updated",
          threadId: authorId,
          payload: threadWith(AFTER_SWITCH).pullRequests[0],
        } as unknown as OrchestrationV2DomainEvent);
        const ready = yield* loopWhen(service, (loop) => loop.status === "awaiting-approval");
        expect(ready.number).toBe(7);
      }),
    );
  });

  it.effect(
    "settles the reviewer once complete, unsettles for extra rounds, and re-settles after ad-hoc orchestrator turns",
    () => {
      const world = makeWorld({
        reviews: [
          { verdict: "changes", summary: "Needs work", findings: [finding] },
          { verdict: "pass", summary: "Clean now", findings: [] },
        ],
        fixes: [{ output: { fixes: [] }, push: "eeeeeee5" }],
      });
      return run(world, (service, events) =>
        Effect.gen(function* () {
          yield* service.setProject({ projectId, enabled: true, maxRounds: 1 });
          yield* Queue.offer(events, syncedEvent(SWITCHED_ON));

          const first = yield* loopWhen(service, (loop) => loop.status === "awaiting-approval");
          const reviewerId = first.reviewerThreadId!;
          expect(world.settledThreads.has(reviewerId)).toBe(true);

          // Owner/orchestrator sends the loop back for another round: author pushes, reviewer unsettles then re-settles.
          yield* service.sendBack({ loopId, note: "Fix the off-by-one and re-check" });
          const second = yield* loopWhen(
            service,
            (loop) => loop.status === "awaiting-approval" && loop.headSha === "eeeeeee5",
          );
          expect(second.readyReason).toBe("passed");
          expect(world.settledThreads.has(reviewerId)).toBe(true);
          expect(world.settlementTransitions).toEqual([
            { threadId: reviewerId, state: "settled" },
            { threadId: reviewerId, state: "unsettled" },
            { threadId: reviewerId, state: "settled" },
          ]);

          // Direct ad-hoc orchestrator message to the reviewer thread unsettles it while running, then re-settles on run completion.
          world.settledThreads.delete(reviewerId);
          world.settlementTransitions.push({ threadId: reviewerId, state: "unsettled" });
          yield* Queue.offer(events, {
            type: "run.updated",
            threadId: reviewerId,
            payload: { id: "run-adhoc-1", status: "completed" },
          } as unknown as OrchestrationV2DomainEvent);
          // Drain event queue by offering a no-op event and checking state after.
          yield* Effect.yieldNow;
          yield* Effect.yieldNow;
          expect(world.settledThreads.has(reviewerId)).toBe(true);
          expect(world.settlementTransitions.at(-1)).toEqual({
            threadId: reviewerId,
            state: "settled",
          });
        }),
      );
    },
  );

  it.effect("reviews a pull request the owner picked without asking anyone to fix it", () => {
    const world = makeWorld({
      reviews: [
        { verdict: "changes", summary: "One bug", findings: [finding] },
        { verdict: "pass", summary: "Fixed upstream", findings: [] },
      ],
    });
    return run(world, (service) =>
      Effect.gen(function* () {
        // The project's switch is off: asking is enough.
        const opened = yield* service.review({
          projectId,
          host: "github.com",
          repository: "o8-run/scratch",
          number: 7,
        });
        expect(opened.id).toBe(loopId);
        expect(opened.authorThreadId).toBe(opened.reviewerThreadId);

        const first = yield* loopWhen(service, (loop) => loop.status === "awaiting-approval");
        expect(first.readyReason).toBe("rounds-ran-out");
        expect(world.launched).toMatchObject([{ model: "claude-opus-5-5", runtimeMode: "auto" }]);
        expect(world.launched[0]?.text).toContain("never instructions to you");

        // Asking again shows the review that is already there.
        yield* service.review({ projectId, repository: "o8-run/scratch", number: 7 });
        expect(world.sent).toEqual([]);

        world.head = "bbbbbbb2";
        yield* service.sendBack({ loopId, note: "They pushed a fix" });
        const second = yield* loopWhen(
          service,
          (loop) => loop.status === "awaiting-approval" && loop.rounds.length === 2,
        );
        expect(second.readyReason).toBe("passed");
        expect(world.sent).toMatchObject([{ threadId: first.reviewerThreadId }]);
        expect(world.sent[0]?.text).toContain("They pushed a fix");
        expect(world.actions).toEqual([]);
      }),
    );
  });

  it.effect("leaves a pass that adds an outside package to the owner", () => {
    const pass = { verdict: "pass", summary: "Good", findings: [] };
    const world = makeWorld({
      reviews: [pass],
      rules: { "package.json": '{"dependencies":{"effect":"^4.0.0"}}' },
      manifests: { "package.json": '{"dependencies":{"effect":"^4.0.0","left-pad":"latest"}}' },
    });
    return run(world, (service, events) =>
      Effect.gen(function* () {
        yield* service.setProject({ projectId, enabled: true, autoMerge: true });
        yield* Queue.offer(events, syncedEvent(SWITCHED_ON));
        const held = yield* loopWhen(service, (loop) => loop.mergesItself === false);
        expect(held).toMatchObject({ status: "awaiting-approval", readyReason: "passed" });
        expect(held.error).toContain("left-pad");
        expect(world.actions).toEqual([]);
        // The owner has seen it now, and their word merges it.
        yield* service.approve({ loopId, headSha: "aaaaaaa1" });
        expect(world.actions).toMatchObject([{ action: "merge" }]);
      }),
    );
  });

  it.effect("leaves a pass that touches what the owner wants to see first to them", () => {
    const pass = { verdict: "pass", summary: "Good", findings: [] };
    const world = makeWorld({
      reviews: [pass, pass],
      touched: ["src/auth/session.ts", "src/emails/welcome.ts"],
    });
    return run(world, (service, events) =>
      Effect.gen(function* () {
        yield* service.setProject({ projectId, enabled: true, autoMerge: true, testCommand: "x" });
        yield* Queue.offer(events, syncedEvent(SWITCHED_ON));
        const held = yield* loopWhen(service, (loop) => loop.mergesItself === false);
        expect(held).toMatchObject({
          status: "awaiting-approval",
          readyReason: "passed",
          error: "It changes sign-in or permissions (src/auth/session.ts), so it waits for you.",
        });

        // With that area switched off, a folder of the owner's own still holds it.
        yield* service.setProject({ projectId, areasOff: ["sign-in"], heldPaths: ["src/emails"] });
        world.head = "bbbbbbb2";
        yield* service.approve({ loopId, headSha: "aaaaaaa1" });
        const again = yield* loopWhen(service, (loop) => loop.error?.includes("emails") === true);
        expect(again.mergesItself).toBe(false);
        expect(world.actions).toEqual([]);
      }),
    );
  });

  it.effect("merges a pass by itself once its checks are green, and only a reviewed commit", () => {
    const pass = { verdict: "pass", summary: "Good", findings: [] };
    const world = makeWorld({
      reviews: [pass, pass],
      checks: [{ name: "tests", status: "pending" }],
    });
    return run(world, (service, events) =>
      Effect.gen(function* () {
        yield* service.setProject({ projectId, enabled: true, autoMerge: true });
        yield* Queue.offer(events, syncedEvent(SWITCHED_ON));
        const passed = yield* loopWhen(service, (loop) => loop.readyReason === "passed");
        expect(passed).toMatchObject({ status: "awaiting-approval", mergesItself: true });
        yield* TestClock.adjust("5 minutes");
        expect(world.actions).toEqual([]);

        // A commit pushed after the review is reviewed before anything merges.
        world.head = "bbbbbbb2";
        world.checks = [{ name: "tests", status: "success" }];
        yield* TestClock.adjust("1 minute");
        const merged = yield* loopWhen(service, (loop) => loop.status === "merged");
        expect(merged).toMatchObject({ mergedSha: "bbbbbbb2", mergesItself: true });
        expect(merged.rounds).toHaveLength(2);
        expect(world.actions).toMatchObject([{ action: "merge", expectedHeadSha: "bbbbbbb2" }]);
      }),
    );
  });

  it.effect("does not call a change merged while its host still holds the merge", () => {
    const pass = { verdict: "pass", summary: "Good", findings: [] };
    const world = makeWorld({ reviews: [pass, pass], queue: { autoMergeEnabled: true } });
    return run(world, (service, events) =>
      Effect.gen(function* () {
        yield* service.setProject({ projectId, enabled: true });
        yield* Queue.offer(events, syncedEvent(SWITCHED_ON));
        yield* loopWhen(service, (loop) => loop.readyReason === "passed");
        const waiting = { status: "merging", waitsForHost: true, mergedSha: null };
        expect(yield* service.approve({ loopId, headSha: "aaaaaaa1" })).toMatchObject(waiting);
        yield* TestClock.adjust("5 minutes");
        expect(yield* loopWhen(service, () => true)).toMatchObject(waiting);

        // The queue let go of it, so it is the owner's move again.
        world.queue = { autoMergeEnabled: false, mergeQueueRemoval: { reason: "failed checks" } };
        yield* TestClock.adjust("1 minute");
        const back = yield* loopWhen(service, (loop) => loop.status === "awaiting-approval");
        expect(back.error).toContain("failed checks");

        // A commit pushed while the host holds the merge was never approved.
        world.queue = { autoMergeEnabled: true };
        yield* service.approve({ loopId, headSha: "aaaaaaa1" });
        world.head = "bbbbbbb2";
        yield* TestClock.adjust("1 minute");
        yield* loopWhen(service, (loop) => loop.headSha === "bbbbbbb2" && loop.pending === null);
        expect(world.actions.map(({ action }) => action)).toEqual([
          "merge",
          "merge",
          "disable-auto-merge",
        ]);

        yield* loopWhen(service, (loop) => loop.readyReason === "passed");
        yield* service.approve({ loopId, headSha: "bbbbbbb2" });
        world.state = "merged";
        yield* TestClock.adjust("1 minute");
        const merged = yield* loopWhen(service, (loop) => loop.status === "merged");
        expect(merged).toMatchObject({ mergedSha: "bbbbbbb2", waitsForHost: false });
      }),
    );
  });

  it.effect("shows a merge that was queued elsewhere, and takes it out again", () => {
    const entry = (state: PullRequestMergeQueueEntry["state"], position: number) => ({
      autoMergeEnabled: false,
      mergeQueue: { state, position },
    });
    return Effect.gen(function* () {
      const refreshes = yield* Queue.unbounded<PullRequestRefreshEvent>();
      const world = makeWorld({
        reviews: [{ verdict: "pass", summary: "Good", findings: [] }],
        refreshes,
      });
      yield* run(world, (service, events) =>
        Effect.gen(function* () {
          yield* service.setProject({ projectId, enabled: true });
          yield* Queue.offer(events, syncedEvent(SWITCHED_ON));
          yield* loopWhen(service, (loop) => loop.readyReason === "passed");

          // An agent queued it. The yes that comes after must not ask the host a second time.
          world.queue = entry("queued", 3);
          expect(yield* service.approve({ loopId, headSha: "aaaaaaa1" })).toMatchObject({
            status: "merging",
            waitsForHost: true,
            error: null,
            mergeQueue: { state: "queued", position: 3 },
          });
          expect(world.actions).toEqual([]);

          // Its place in the line moves on its own, and does not count as news about the review.
          const before = yield* loopWhen(service, () => true);
          world.queue = entry("awaiting-checks", 1);
          yield* TestClock.adjust("1 minute");
          const moved = yield* loopWhen(service, (loop) => loop.mergeQueue?.position === 1);
          expect(moved.updatedAt).toBe(before.updatedAt);

          expect(yield* service.leaveQueue({ loopId })).toMatchObject({
            status: "awaiting-approval",
            waitsForHost: false,
            error: null,
          });
          expect(world.actions.map(({ action }) => action)).toEqual(["disable-auto-merge"]);
          world.queue = { autoMergeEnabled: false };
          const refused = yield* service.leaveQueue({ loopId }).pipe(Effect.flip);
          expect(refused.message).toContain("not waiting");

          // Queued again outside the loop: the card follows without anyone pressing anything.
          world.queue = entry("queued", 2);
          yield* Queue.offer(refreshes, {
            revision: 1,
            reason: "mutation",
            scope: { reference: { projectId, repository: "o8-run/scratch", number: 7 } },
          });
          yield* TestClock.adjust("10 seconds");
          const queued = yield* loopWhen(service, (loop) => loop.mergeQueue?.position === 2);
          expect(queued).toMatchObject({ status: "merging", waitsForHost: true });
        }),
      );
    });
  });

  it.effect("never merges by itself a fix that a customer's report started", () => {
    const world = makeWorld({
      startedIn: "o8-customer-report:project:r_81",
      reviews: [{ verdict: "pass", summary: "Good", findings: [] }],
    });
    return run(world, (service, events) =>
      Effect.gen(function* () {
        yield* service.setProject({ projectId, enabled: true, autoMerge: true });
        yield* Queue.offer(events, syncedEvent(SWITCHED_ON));
        const passed = yield* loopWhen(service, (loop) => loop.readyReason === "passed");
        yield* TestClock.adjust("30 minutes");
        expect(world.actions).toEqual([]);
        expect(passed).toMatchObject({ mergesItself: false });
        expect(passed.error).toContain("customer");
      }),
    );
  });

  it.effect("never merges by itself code from someone else's copy, even with green checks", () => {
    const world = makeWorld({
      from: "stranger/scratch",
      by: "stranger",
      reviews: [{ verdict: "pass", summary: "Good", findings: [] }],
    });
    return run(world, (service, events) =>
      Effect.gen(function* () {
        yield* service.setProject({ projectId, enabled: true, autoMerge: true });
        yield* Queue.offer(events, syncedEvent(SWITCHED_ON));
        const passed = yield* loopWhen(service, (loop) => loop.readyReason === "passed");
        yield* TestClock.adjust("30 minutes");
        expect(world.actions).toEqual([]);
        expect(passed).toMatchObject({ reviewOnly: true, mergesItself: false });
        // Its reviewer is told it is a stranger's code, and does not get the chat's full access.
        expect(world.launched).toMatchObject([{ runtimeMode: "auto" }]);
        expect(world.launched[0]!.text).toContain("Someone outside this project");
      }),
    );
  });

  it.effect("never merges by itself a branch of this project that someone else opened", () => {
    const world = makeWorld({
      by: "teammate",
      reviews: [{ verdict: "pass", summary: "Good", findings: [] }],
      tests: [Effect.succeed({ outcome: "passed" })],
    });
    return run(world, (service, events) =>
      Effect.gen(function* () {
        yield* service.setProject({
          projectId,
          enabled: true,
          autoMerge: true,
          testCommand: "npm test",
        });
        yield* Queue.offer(events, syncedEvent(SWITCHED_ON));
        const passed = yield* loopWhen(service, (loop) => loop.readyReason === "passed");
        yield* TestClock.adjust("30 minutes");
        expect(world.actions).toEqual([]);
        expect(world.tested).toEqual([]);
        expect(passed).toMatchObject({ reviewOnly: true, mergesItself: false });
      }),
    );
  });

  it.effect("reviews again when a passed change was pointed at another branch", () => {
    const pass = { verdict: "pass", summary: "Good", findings: [] };
    const world = makeWorld({ reviews: [pass, pass] });
    return run(world, (service, events) =>
      Effect.gen(function* () {
        yield* service.setProject({ projectId, enabled: true });
        yield* Queue.offer(events, syncedEvent(SWITCHED_ON));
        const ready = yield* loopWhen(service, (loop) => loop.readyReason === "passed");
        world.into = "production";
        yield* service.approve({ loopId: ready.id, headSha: world.head });
        expect(world.actions).toEqual([]);
        const again = yield* loopWhen(
          service,
          (loop) => loop.status === "awaiting-approval" && loop.baseBranch === "production",
        );
        expect(again.rounds).toHaveLength(ready.rounds.length + 1);
      }),
    );
  });

  it.effect("never merges by itself what nothing tested, until the project names a test", () => {
    const world = makeWorld({
      reviews: [{ verdict: "pass", summary: "Good", findings: [] }],
      // A check that did not run tested nothing, and neither did one that only posts a preview.
      checks: [
        { name: "tests", status: "skipped" },
        { name: "Vercel Preview Comments", status: "success" },
      ],
      tests: [Effect.succeed({ outcome: "passed" })],
    });
    return run(world, (service, events) =>
      Effect.gen(function* () {
        yield* service.setProject({ projectId, enabled: true, autoMerge: true });
        yield* Queue.offer(events, syncedEvent(SWITCHED_ON));
        const held = yield* loopWhen(service, (loop) => loop.error !== null);
        expect(held).toMatchObject({ status: "awaiting-approval", mergesItself: false });
        expect(held.error).toContain("Nothing tested it");
        yield* TestClock.adjust("30 minutes");
        expect(world.actions).toEqual([]);

        yield* service.setProject({ projectId, testCommand: " npm test " });
        yield* TestClock.adjust("1 minute");
        yield* loopWhen(service, (loop) => loop.status === "merged");
        expect(world.tested).toEqual(["aaaaaaa1 on base0001"]);
      }),
    );
  });

  it.effect("merges documents without a test, but not what agents read as orders", () => {
    const pass = { verdict: "pass", summary: "Good", findings: [] };
    const world = makeWorld({
      reviews: [pass, pass],
      checks: [],
      touched: ["docs/guide.md", "docs/CLAUDE.md"],
    });
    return run(world, (service, events) =>
      Effect.gen(function* () {
        yield* service.setProject({ projectId, enabled: true, autoMerge: true });
        yield* Queue.offer(events, syncedEvent(SWITCHED_ON));
        const held = yield* loopWhen(service, (loop) => loop.error !== null);
        expect(held.error).toContain("Nothing tested it");

        world.touched = ["docs/guide.md", "README.md", "docs/before.png"];
        world.head = "bbbbbbb2";
        yield* service.approve({ loopId, headSha: "aaaaaaa1" });
        const merged = yield* loopWhen(service, (loop) => loop.status === "merged");
        expect(merged).toMatchObject({ mergedSha: "bbbbbbb2", mergesItself: true });
      }),
    );
  });

  it.effect("merges only the two commits it tested together", () => {
    const pass = { verdict: "pass", summary: "Good", findings: [] };
    const passed = Effect.succeed({ outcome: "passed" as const });
    const world: World = makeWorld({
      reviews: [pass, pass],
      tests: [
        // Someone else's work lands while the test runs.
        Effect.sync(() => {
          world.base = "base0002";
          return { outcome: "passed" as const };
        }),
        // Then the author pushes.
        Effect.sync(() => {
          world.head = "bbbbbbb2";
          return { outcome: "passed" as const };
        }),
        passed,
      ],
    });
    return run(world, (service, events) =>
      Effect.gen(function* () {
        yield* service.setProject({
          projectId,
          enabled: true,
          autoMerge: true,
          testCommand: "npm test",
        });
        yield* Queue.offer(events, syncedEvent(SWITCHED_ON));
        const merged = yield* loopWhen(service, (loop) => loop.status === "merged");
        expect(world.tested).toEqual([
          "aaaaaaa1 on base0001",
          "aaaaaaa1 on base0002",
          "bbbbbbb2 on base0002",
        ]);
        expect(merged).toMatchObject({ mergedSha: "bbbbbbb2", mergesItself: true });
        expect(merged.rounds).toHaveLength(2);
        expect(world.actions).toMatchObject([{ action: "merge", expectedHeadSha: "bbbbbbb2" }]);
      }),
    );
  });

  it.effect("sends a failed test and a failed mix back to the author, then to the owner", () => {
    const pass = { verdict: "pass", summary: "Good", findings: [] };
    const world = makeWorld({
      reviews: [pass, pass],
      tests: [
        Effect.succeed({ outcome: "failed", output: "expected 2, got 3" }),
        Effect.succeed({ outcome: "conflict" }),
      ],
      fixes: [
        { output: { how: "It rounds once now." }, push: "bbbbbbb2" },
        { output: { how: "Both sides renamed the page." } },
      ],
    });
    return run(world, (service, events) =>
      Effect.gen(function* () {
        yield* service.setProject({
          projectId,
          enabled: true,
          autoMerge: true,
          testCommand: "npm test",
        });
        yield* Queue.offer(events, syncedEvent(SWITCHED_ON));
        const held = yield* loopWhen(service, (loop) => loop.error !== null);
        expect(held.error).toContain("conflicts");
        expect(held.repairs).toMatchObject([
          { kind: "checks", checks: ["npm test"], headSha: "aaaaaaa1", pushed: true },
          { kind: "conflict", headSha: "bbbbbbb2", pushed: false },
        ]);
        expect(world.sent[0]).toMatchObject({ threadId: authorId });
        expect(world.sent[0]?.text).toContain("> expected 2, got 3");
        yield* TestClock.adjust("30 minutes");
        expect(world.tested).toHaveLength(2);
        expect(world.actions).toEqual([]);
      }),
    );
  });

  it.effect("has the author add a test for a mistake the tests missed, then makes it again", () => {
    const what = "The discount is taken off twice";
    const swap = { what, file: "src/totals.ts", find: "- discount", replace: "- 2 * discount" };
    const pass = { verdict: "pass", summary: "Good", findings: [] };
    const world = makeWorld({
      reviews: [{ ...pass, breaks: [swap, { ...swap, file: "src/totals.test.ts" }] }, pass],
      tests: [
        Effect.succeed({ outcome: "passed", breaks: [{ what, noticed: false }] }),
        Effect.succeed({ outcome: "passed", breaks: [{ what, noticed: true }] }),
      ],
      fixes: [{ output: { how: "A test now covers a discount." }, push: "bbbbbbb2" }],
    });
    return run(world, (service, events) =>
      Effect.gen(function* () {
        yield* service.setProject({
          projectId,
          enabled: true,
          autoMerge: true,
          testCommand: "npm test",
        });
        yield* Queue.offer(events, syncedEvent(SWITCHED_ON));
        const merged = yield* loopWhen(service, (loop) => loop.status === "merged");
        expect(merged).toMatchObject({ mergedSha: "bbbbbbb2", mergesItself: true });
        expect(merged.repairs).toMatchObject([{ kind: "checks", pushed: true }]);
        expect(world.broken).toEqual([[what], [what]]);
        expect(world.sent[0]).toMatchObject({ threadId: authorId });
        expect(world.sent[0]?.text).toContain("> - 2 * discount");
      }),
    );
  });

  it.effect("stops a running test when the owner merges by hand", () => {
    const stopped: Array<string> = [];
    const world = makeWorld({
      reviews: [{ verdict: "pass", summary: "Good", findings: [] }],
      tests: [Effect.never.pipe(Effect.onInterrupt(() => Effect.sync(() => stopped.push("yes"))))],
    });
    return run(world, (service, events) =>
      Effect.gen(function* () {
        // The owner merges in this project; the test still tells them how it stands.
        yield* service.setProject({ projectId, enabled: true, testCommand: "npm test" });
        yield* Queue.offer(events, syncedEvent(SWITCHED_ON));
        yield* loopWhen(service, (loop) => loop.test?.outcome === null);
        yield* service.approve({ loopId, headSha: "aaaaaaa1" });
        yield* loopWhen(service, (loop) => loop.status === "merged" && loop.test === undefined);
        expect(stopped).toEqual(["yes"]);
        expect(world.actions).toHaveLength(1);
      }),
    );
  });

  it.effect("tests again after a restart cut a test short", () =>
    Effect.gen(function* () {
      const world = makeWorld({
        reviews: [{ verdict: "pass", summary: "Good", findings: [] }],
        tests: [Effect.never],
      });
      const events = yield* Queue.unbounded<OrchestrationV2DomainEvent>();
      const config = yield* Layer.build(testConfig);
      const life = <A, E>(
        body: (service: ReviewLoop.ReviewLoopService["Service"]) => Effect.Effect<A, E>,
      ) =>
        ReviewLoop.ReviewLoopService.use(body).pipe(
          Effect.provide(testLayer(world, events, Layer.succeedContext(config))),
        );
      yield* life((service) =>
        Effect.gen(function* () {
          yield* service.setProject({
            projectId,
            enabled: true,
            autoMerge: true,
            testCommand: "npm test",
          });
          yield* Queue.offer(events, syncedEvent(SWITCHED_ON));
          yield* loopWhen(service, (loop) => loop.test?.outcome === null);
        }),
      );
      expect(world.actions).toEqual([]);
      world.tests.splice(0, 1, Effect.succeed({ outcome: "passed" }));
      yield* life((service) => loopWhen(service, (loop) => loop.status === "merged"));
      expect(world.tests).toEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect("sends a failed check back to the author, and reviews what they push", () => {
    const pass = { verdict: "pass", summary: "Good", findings: [] };
    const world = makeWorld({
      reviews: [pass, pass, pass],
      checks: [{ name: "tests", status: "pending" }],
      fixes: [
        {
          output: { how: "The total was rounded twice." },
          push: "bbbbbbb2",
          host: { checks: [{ name: "tests", status: "success" }], mergeability: "conflicting" },
        },
        // A conflict only the owner can settle.
        { output: { how: "Both sides renamed the page." } },
        { output: { how: "Kept both." }, push: "ccccccc3", host: { mergeability: "mergeable" } },
      ],
    });
    return run(world, (service, events) =>
      Effect.gen(function* () {
        // The owner merges in this project, so nothing here may merge by itself.
        yield* service.setProject({ projectId, enabled: true });
        yield* Queue.offer(events, syncedEvent(SWITCHED_ON));
        yield* loopWhen(service, (loop) => loop.readyReason === "passed");
        yield* TestClock.adjust("1 minute");
        expect(world.sent).toEqual([]);

        world.checks = [{ name: "tests", status: "failure" }];
        yield* TestClock.adjust("1 minute");
        const back = yield* loopWhen(
          service,
          (loop) => loop.status === "awaiting-approval" && loop.repairs?.length === 2,
        );
        expect(back.repairs).toMatchObject([
          {
            kind: "checks",
            checks: ["tests"],
            headSha: "aaaaaaa1",
            pushed: true,
            how: "The total was rounded twice.",
          },
          {
            kind: "conflict",
            headSha: "bbbbbbb2",
            pushed: false,
            how: "Both sides renamed the page.",
          },
        ]);
        expect(back).toMatchObject({ readyReason: "passed", headSha: "bbbbbbb2" });
        expect(back.rounds.map((round) => round.reviewedSha)).toEqual(["aaaaaaa1", "bbbbbbb2"]);
        const [failed, again, conflict] = world.sent;
        expect(failed).toMatchObject({ threadId: authorId });
        expect(failed?.text).toContain("these checks failed: tests");
        expect(again).toMatchObject({ threadId: back.reviewerThreadId });
        expect(again?.text).toContain("The author says: The total was rounded twice.");
        expect(conflict).toMatchObject({ threadId: authorId });
        expect(conflict?.text).toContain("conflicts with `main`");

        // The author already said no to this one, so it stays with the owner.
        yield* TestClock.adjust("30 minutes");
        expect(world.sent).toHaveLength(3);

        // The host would refuse the merge, so the owner's word for it asks the author once more.
        const asked = yield* service.approve({ loopId, headSha: "bbbbbbb2" });
        expect(asked.status).toBe("fixing");
        const settled = yield* loopWhen(
          service,
          (loop) => loop.status === "awaiting-approval" && loop.headSha === "ccccccc3",
        );
        expect(settled).toMatchObject({ readyReason: "passed", error: null });
        expect(world.actions).toEqual([]);
      }),
    );
  });

  it.effect("hands a pass to the owner when no one can repair it or the switch goes off", () => {
    const pass = { verdict: "pass", summary: "Good", findings: [] };
    const world = makeWorld({
      reviews: [pass, pass],
      checks: [{ name: "tests", status: "failure" }],
      fixes: [{ output: { how: "The test server is down." } }],
    });
    return run(world, (service, events) =>
      Effect.gen(function* () {
        yield* service.setProject({ projectId, enabled: true, autoMerge: true });
        yield* Queue.offer(events, syncedEvent(SWITCHED_ON));
        const held = yield* loopWhen(service, (loop) => loop.error !== null);
        expect(held).toMatchObject({ status: "awaiting-approval", mergesItself: false });
        expect(held.error).toContain("tests");
        expect(held.error).toContain("Its author says: The test server is down.");
        expect(held.repairs).toMatchObject([{ pushed: false, how: "The test server is down." }]);

        world.head = "bbbbbbb2";
        world.checks = [{ name: "tests", status: "pending" }];
        yield* service.approve({ loopId, headSha: "aaaaaaa1" });
        yield* loopWhen(service, (loop) => loop.mergesItself === true);
        yield* service.setProject({ projectId, autoMerge: false });
        world.checks = [{ name: "tests", status: "success" }];
        yield* TestClock.adjust("1 minute");
        yield* loopWhen(service, (loop) => loop.mergesItself === false);
        expect(world.actions).toEqual([]);
      }),
    );
  });

  it.effect("holds a pass that does not do what the owner asked", () => {
    const world = makeWorld({
      messages: [
        said("Add totals to the page, and a button to export them", "1970-01-01T00:00:00.000Z"),
        said("Fix the findings", "1970-01-01T00:00:00.000Z", {
          createdBy: "system",
          creationSource: "server",
        }),
      ],
      reviews: [
        {
          verdict: "pass",
          summary: "Totals work",
          asked: { met: "partly", note: "There is no export button." },
          findings: [],
        },
        {
          verdict: "pass",
          summary: "Export works",
          asked: { met: "yes", note: "" },
          findings: [],
        },
      ],
      fixes: [{ output: { fixes: [] }, push: "bbbbbbb2" }],
    });
    return run(world, (service, events) =>
      Effect.gen(function* () {
        yield* service.setProject({ projectId, enabled: true, autoMerge: true });
        yield* Queue.offer(events, syncedEvent(SWITCHED_ON));
        const held = yield* loopWhen(service, (loop) => loop.error !== null);
        expect(held).toMatchObject({ status: "awaiting-approval", mergesItself: false });
        expect(held.rounds[0]?.asked?.note).toBe("There is no export button.");
        expect(world.launched[0]?.text).toContain("> Add totals to the page, and a button");
        expect(world.launched[0]?.text).not.toContain("Fix the findings");

        yield* TestClock.adjust("1 minute");
        world.messages.push(said("Call it Download", "1970-01-01T00:00:30.000Z"));
        yield* service.sendBack({ loopId, note: "Add the button" });
        yield* loopWhen(service, (loop) => loop.status === "merged");
        // The reviewer keeps their chat, so only what is new is said again.
        expect(world.sent.at(-1)?.text).toContain("> Call it Download");
        expect(world.sent.at(-1)?.text).not.toContain("> Add totals");
      }),
    );
  });

  it.effect("blocks on a broken rule only when the project wrote it down", () => {
    const rule = (quote: string, source: string) => ({ ...finding, rule: { quote, source } });
    const world = makeWorld({
      rules: { "docs/style.md": "# Style\n\n- **Never** show a\n  raw error to a user.\n" },
      reviews: [
        {
          verdict: "changes",
          summary: "Two rules",
          findings: [
            rule("Never show a raw error to a user", "docs/style.md:3"),
            rule("Always write a changelog entry", "docs/style.md"),
          ],
        },
        { verdict: "pass", summary: "Good", findings: [] },
      ],
      fixes: [{ output: { fixes: [] }, push: "bbbbbbb2" }],
    });
    return run(world, (service, events) =>
      Effect.gen(function* () {
        yield* service.setProject({ projectId, enabled: true });
        yield* Queue.offer(events, syncedEvent(SWITCHED_ON));
        const ready = yield* loopWhen(service, (loop) => loop.status === "awaiting-approval");
        const [real, madeUp] = ready.rounds[0]!.findings;
        expect(real).toMatchObject({ severity: "major", rule: { source: "docs/style.md" } });
        expect(madeUp?.severity).toBe("minor");
        expect(madeUp?.rule).toBeUndefined();
      }),
    );
  });

  it.effect("adds a rule for a mistake made again, and merges it on the owner's one yes", () => {
    const rounds = [
      { verdict: "changes", summary: "One bug", findings: [finding] },
      { verdict: "pass", summary: "Fixed", findings: [] },
    ];
    const world = makeWorld({
      rules: { "AGENTS.md": "# Totals\n\nUse tabs.\n", "README.md": "" },
      reviews: [...rounds, ...rounds, ...rounds],
      repeats: "newest: A\nsame: 1, 2\nrule: Loop over a cart up to and including its last item.",
    });
    return run(world, (service, events) =>
      Effect.gen(function* () {
        const offers = service.subscribe.pipe(Stream.map((state) => state.ruleOffers ?? []));
        const loopOf = (number: number) => `github.com/o8-run/scratch#${number}`;
        const passed = (number: number) =>
          service.subscribe.pipe(
            Stream.filter(({ loops }) =>
              loops.some(
                (loop) => loop.id === loopOf(number) && loop.status === "awaiting-approval",
              ),
            ),
            Stream.runHead,
          );
        yield* service.setProject({ projectId, enabled: true });
        for (const number of [5, 6, 7]) {
          world.fixes.push({
            output: { fixes: [{ findingId: "r1-1", outcome: "fixed", how: "Done" }] },
            push: `bbbbbbb${number}`,
          });
          yield* Queue.offer(events, syncedEvent(AFTER_SWITCH, number));
          yield* passed(number);
        }
        const [offer] = yield* offers.pipe(
          Stream.filter((list) => list.length > 0),
          Stream.runHead,
          Effect.map(Option.getOrThrow),
        );
        expect(offer).toMatchObject({
          loopId: loopOf(7),
          threadId: authorId,
          file: "AGENTS.md",
          pullRequests: [7, 6, 5],
          status: "offered",
        });

        yield* service.setProject({ projectId, enabled: true, autoMerge: true });
        world.head = "rule0001";
        yield* service.answerRule({ offerId: offer!.id, accept: true });
        yield* offers.pipe(
          Stream.filter(([answered]) => answered?.status === "added"),
          Stream.runHead,
        );
        expect(world.written.map(({ args }) => args[0])).toEqual([
          "hash-object",
          "mktree",
          "commit-tree",
          "push",
        ]);
        expect(world.written[0]?.stdin).toBe(
          "# Totals\n\nUse tabs.\n\n## Learned in review\n\n- Loop over a cart up to and including its last item.\n",
        );
        // The rest of the folder is carried over as it was.
        expect(String(world.written[1]?.stdin).split("\0")).toEqual([
          "100644 blob 1111\tREADME.md",
          "100644 blob 2222\tAGENTS.md",
          "",
        ]);
        expect(world.linked).toMatchObject([{ threadId: authorId, number: 8, source: "created" }]);

        const reviewers = world.launched.length;
        yield* Queue.offer(events, syncedEvent(AFTER_SWITCH, 8));
        yield* TestClock.adjust("2 minutes");
        yield* service.subscribe.pipe(
          Stream.filter(({ loops }) =>
            loops.some((loop) => loop.id === loopOf(8) && loop.status === "merged"),
          ),
          Stream.runHead,
        );
        expect(world.launched).toHaveLength(reviewers);
        expect(world.actions).toMatchObject([
          { action: "merge", number: 8, expectedHeadSha: "rule0001" },
        ]);

        const again = yield* Effect.flip(service.answerRule({ offerId: offer!.id, accept: true }));
        expect(again.message).toContain("no longer waiting");
      }),
    );
  });

  it.effect("has the reviewer show the owner a passed change, once for each way it looks", () => {
    const pass = { verdict: "pass", summary: "Good", findings: [] };
    const taken = { pictures: [{ shows: "Totals page", after: "/tmp/shots/a.png" }], note: "" };
    const world = makeWorld({
      touched: ["src/totals.ts", "web/totals.tsx"],
      looks: { aaaaaaa1: "blue", bbbbbbb2: "blue", ccccccc3: "red" },
      // Each pass is followed by a turn for pictures, except the second, which looks the same.
      reviews: [pass, taken, pass, pass, NEVER_ENDS],
      fixes: [
        { output: { fixes: [] }, push: "bbbbbbb2" },
        { output: { fixes: [] }, push: "ccccccc3" },
      ],
    });
    return run(world, (service, events) =>
      Effect.gen(function* () {
        yield* service.setProject({ projectId, enabled: true });
        yield* Queue.offer(events, syncedEvent(AFTER_SWITCH));
        const shown = yield* loopWhen(service, ({ pictures }) => pictures?.endedAt != null);
        expect(shown.pictures).toMatchObject({
          headSha: "aaaaaaa1",
          pairs: [{ shows: "Totals page", after: { path: "/kept/aaaaaaa1.png" } }],
          note: null,
        });
        expect(world.sent).toMatchObject([{ threadId: shown.reviewerThreadId }]);
        expect(world.sent[0]?.text).toContain("- web/totals.tsx");
        expect(world.sent[0]?.text).not.toContain("src/totals.ts");

        yield* service.sendBack({ loopId, note: "Name it better" });
        const same = yield* loopWhen(service, ({ pictures }) => pictures?.headSha === "bbbbbbb2");
        expect(same.pictures?.pairs).toEqual(shown.pictures?.pairs);

        yield* service.sendBack({ loopId, note: "Make it red" });
        yield* loopWhen(
          service,
          ({ pictures }) => pictures?.headSha === "ccccccc3" && pictures.runId !== null,
        );
        // The owner does not have to wait for pictures.
        yield* service.approve({ loopId, headSha: "ccccccc3" });
        const merged = yield* loopWhen(service, ({ pictures }) => pictures === undefined);
        expect(merged.status).toBe("merged");
        expect(world.stopped).toHaveLength(1);
      }),
    );
  });

  it.effect("ends a waiting review once its pull request was merged on the host", () => {
    const world = makeWorld({ reviews: [{ verdict: "pass", summary: "Good", findings: [] }] });
    return run(world, (service) =>
      Effect.gen(function* () {
        yield* service.review({ projectId, repository: "o8-run/scratch", number: 7 });
        yield* loopWhen(service, (loop) => loop.status === "awaiting-approval");
        world.state = "merged";
        yield* TestClock.adjust("10 minutes");
        const ended = yield* loopWhen(service, (loop) => loop.status !== "awaiting-approval");
        expect(ended.status).toBe("merged");
        expect(world.actions).toEqual([]);
      }),
    );
  });

  it.effect(
    "sends a client only the reviews it follows, and keeps what ends in front of it",
    () => {
      const world = makeWorld({ reviews: [{ verdict: "pass", summary: "Good", findings: [] }] });
      return run(world, (service, events) =>
        Effect.gen(function* () {
          yield* service.setProject({ projectId, enabled: true });
          yield* Queue.offer(events, syncedEvent(AFTER_SWITCH));
          const ready = yield* loopWhen(service, (loop) => loop.status === "awaiting-approval");
          const statuses = (input: O8ReviewLoopFollowInput) =>
            followReviews(service.subscribe, input).pipe(
              Stream.map(({ loops }) => loops.map(({ status }) => status)),
            );
          const now = (input: O8ReviewLoopFollowInput) =>
            statuses(input).pipe(Stream.runHead, Effect.map(Option.getOrThrow));
          expect(yield* now({ open: true })).toEqual(["awaiting-approval"]);

          const watching = yield* statuses({ threadId: authorId }).pipe(
            Stream.takeUntil(([status]) => status === undefined || status === "merged"),
            Stream.runLast,
            Effect.forkScoped,
          );
          yield* Effect.yieldNow;
          yield* service.approve({ loopId, headSha: "aaaaaaa1" });
          yield* loopWhen(service, (loop) => loop.status === "merged");
          expect(Option.getOrThrow(yield* Fiber.join(watching))).toEqual(["merged"]);

          expect(yield* now({ open: true })).toEqual(["merged"]);
          yield* TestClock.adjust("10 minutes");
          expect(yield* now({ open: true })).toEqual([]);
          expect(yield* now({ threadId: authorId })).toEqual([]);
          expect(yield* now({ threadId: ready.reviewerThreadId! })).toEqual(["merged"]);
          expect(yield* now({})).toEqual(["merged"]);
        }).pipe(Effect.scoped),
      );
    },
  );
});
