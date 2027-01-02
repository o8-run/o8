import { EnvironmentId, ProjectId, RuntimeRequestId, ThreadId } from "@oper8/contracts/baseSchemas";
import type { ScopedThreadRef } from "@oper8/contracts/environment";
import type { O8CustomerReport, O8CustomerReportsState } from "@oper8/contracts/o8CustomerReports";
import type { O8JobLineState } from "@oper8/contracts/o8JobLine";
import type { O8MailState } from "@oper8/contracts/o8Mail";
import type { O8ReviewLoop, O8ReviewLoopState } from "@oper8/contracts/o8ReviewLoop";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { expect, it, vi } from "vite-plus/test";

import { dismissedO8ReviewsAtom, withO8ReviewDismissed } from "../o8Reviews.ts";
import { threadKey } from "./entities.ts";
import { presentThreadShell } from "./models.ts";
import { o8MergeQueuesOf } from "./o8MergeQueue.ts";
import { createO8NeedsAtom, createO8NeedsKnownAtom } from "./o8NeedsYou.ts";
import { v2ThreadShell } from "./orchestrationV2TestFixtures.ts";
import type { PendingThreadRequests } from "./threadRequests.ts";

const local = EnvironmentId.make("local");
const at = (minute: number) => `2026-12-28T10:0${minute}:00.000Z`;

const shell = (id: string, patch: object) => ({
  ...presentThreadShell(local, v2ThreadShell),
  id: ThreadId.make(id),
  title: id,
  ...patch,
});

const stoppedLine: O8JobLineState = {
  lines: [
    {
      projectId: ProjectId.make("project"),
      paused: false,
      base: null,
      mergedSha: null,
      jobs: (["stopped", "waiting"] as const).map((status) => ({
        id: status,
        task: "Move the sign-in page",
        existing: false,
        model: null,
        addedBy: "user",
        runtimeMode: null,
        status,
        doing: null,
        stopped: null,
        attempt: 1,
        tries: 0,
        threadId: null,
        pullRequest: null,
        startedAt: null,
        endedAt: null,
      })),
    },
  ],
};

const review = (id: string, patch: Partial<O8ReviewLoop>): O8ReviewLoop => ({
  id,
  projectId: ProjectId.make("project"),
  authorThreadId: ThreadId.make("author"),
  reviewerThreadId: null,
  reviewerModel: null,
  host: "github.com",
  repository: "o8/app",
  number: 1,
  url: "https://github.com/o8/app/pull/1",
  title: id,
  status: "awaiting-approval",
  readyReason: "passed",
  headSha: "abc",
  rounds: [],
  maxRounds: 2,
  extraRounds: 0,
  pending: null,
  error: null,
  mergedSha: null,
  createdAt: at(0),
  updatedAt: at(0),
  ...patch,
});

const report = (id: string, status: O8CustomerReport["status"]): O8CustomerReport => ({
  projectId: ProjectId.make("project"),
  id,
  text: "The page is blank",
  expected: null,
  page: null,
  version: null,
  at: at(0),
  status,
  attempt: 0,
  threadId: null,
  pullRequest: null,
  stopped: null,
  startedAt: null,
  endedAt: null,
});

it("lists what waits for the owner, the most urgent first, and loads only chats that ask", () => {
  const stopped = review("stopped", { status: "failed", readyReason: null });
  const shells = Atom.make([
    shell("asks", { hasPendingApprovals: true }),
    shell("quiet", {}),
    shell("put off", {
      hasPendingUserInput: true,
      pendingUserInputAt: at(0),
      snoozedAt: at(0),
      snoozedUntil: "2999-01-01T00:00:00.000Z",
    }),
    shell("parent", { pendingSubagentRequest: "approval" as const }),
  ]);
  const requests = Atom.family((key: string) =>
    Atom.make<PendingThreadRequests | null>({
      approvals: [
        {
          requestId: RuntimeRequestId.make(key),
          requestKind: "command",
          createdAt: key.includes("child") ? at(1) : at(2),
          responseCapability: "live",
        },
      ],
      userInputs: [],
    }),
  );
  const reviews = Atom.make(
    AsyncResult.success<O8ReviewLoopState>({
      projects: [],
      loops: [
        stopped,
        review("ready", {}),
        review("merges itself", { mergesItself: true }),
        review("under way", { status: "reviewing", readyReason: null }),
        review("put away", { status: "failed", readyReason: null, putAway: true }),
      ],
    }),
  );
  const mail = Atom.make(
    AsyncResult.success<O8MailState>({
      ready: true,
      accounts: [],
      items: [
        {
          id: "me@example.com/1",
          account: "me@example.com",
          from: "Dana",
          subject: "The lease",
          ask: "Dana wants the lease signed",
          text: "Can you sign it?",
          at: at(0),
          url: "https://mail.google.com",
        },
      ],
    }),
  );
  const reports = Atom.make(
    AsyncResult.success<O8CustomerReportsState>({
      sites: [],
      reports: [report("from a customer", "new"), report("being fixed", "fixing")],
    }),
  );
  const line = Atom.make(AsyncResult.success(stoppedLine));
  const children = Atom.make([shell("child", { hasPendingApprovals: true })]);
  const readRequests = vi.fn((ref: ScopedThreadRef) => requests(threadKey(ref)));
  const needs = createO8NeedsAtom({
    threadShellsAtom: shells,
    childThreadInputsAtom: () => children,
    pendingRequestsAtom: readRequests,
    connectedEnvironmentIdsAtom: Atom.make([local]),
    linesAtom: () => line,
    openReviewsAtom: () => reviews,
    reportsAtom: () => reports,
    mailAtom: () => mail,
  });
  const registry = AtomRegistry.make();
  const unmount = registry.mount(needs);
  const listed = () =>
    registry
      .get(needs)
      .map((need) =>
        need.kind === "review"
          ? need.loop.id
          : need.kind === "job"
            ? `job, ${need.behind} behind`
            : need.kind === "mail"
              ? need.item.ask
              : need.kind === "report"
                ? need.report.id
                : need.title,
      );
  expect(listed()).toEqual([
    "child",
    "asks",
    "job, 1 behind",
    "from a customer",
    "Dana wants the lease signed",
    "ready",
    "stopped",
  ]);
  expect(readRequests).toHaveBeenCalledTimes(2);

  // A chat's row changes with every step of its agent; the list must not.
  const before = registry.get(needs);
  registry.update(shells, (all) => all.map((each) => ({ ...each, updatedAt: at(9) })));
  expect(registry.get(needs)).toBe(before);

  registry.update(dismissedO8ReviewsAtom, (dismissed) => withO8ReviewDismissed(dismissed, stopped));
  expect(listed()).not.toContain("stopped");
  unmount();
  registry.dispose();
});

it("knows that nothing waits only once every computer and chat has answered", () => {
  const nothing = { lines: [], projects: [], loops: [], sites: [], reports: [] };
  const answer = Atom.make<AsyncResult.AsyncResult<typeof nothing, never>>(
    AsyncResult.success(nothing),
  );
  const mail = Atom.make<AsyncResult.AsyncResult<O8MailState, string>>(AsyncResult.initial());
  const connected = Atom.make<ReadonlyArray<EnvironmentId>>([]);
  const chats = Atom.make(false);
  const requests = Atom.make<PendingThreadRequests | null>(null);
  const known = createO8NeedsKnownAtom({
    threadShellsAtom: Atom.make([shell("asks", { hasPendingApprovals: true }), shell("quiet", {})]),
    childThreadInputsAtom: () => Atom.make([]),
    pendingRequestsAtom: () => requests,
    connectedEnvironmentIdsAtom: connected,
    linesAtom: () => answer,
    openReviewsAtom: () => answer,
    reportsAtom: () => answer,
    mailAtom: () => mail,
    chatsKnownAtom: chats,
  });
  const registry = AtomRegistry.make();
  const unmount = registry.mount(known);
  registry.set(chats, true);
  registry.set(requests, { approvals: [], userInputs: [] });
  // A computer that cannot answer has nothing to say, so nobody waits for it.
  registry.set(mail, AsyncResult.fail("no mail here"));
  expect(registry.get(known)).toBe(false);
  registry.set(connected, [local]);
  expect(registry.get(known)).toBe(true);
  registry.set(mail, AsyncResult.initial());
  expect(registry.get(known)).toBe(false);
  registry.set(mail, AsyncResult.fail("no mail here"));
  registry.set(requests, null);
  expect(registry.get(known)).toBe(false);
  unmount();
  registry.dispose();
});

it("puts what is on its way in in the host's own order, below what just went in", () => {
  const onItsWay = (
    id: string,
    number: number,
    mergeQueue: O8ReviewLoop["mergeQueue"],
    patch: Partial<O8ReviewLoop> = {},
  ) =>
    review(id, {
      number,
      status: "merging",
      waitsForHost: true,
      baseBranch: "main",
      ...(mergeQueue === undefined ? {} : { mergeQueue }),
      ...patch,
    });
  const merged = { status: "merged", waitsForHost: false } as const;
  const loops = [
    onItsWay("third", 1, { state: "queued", position: 3 }, { statusSince: at(1) }),
    onItsWay("its checks", 2, undefined, { statusSince: at(0) }),
    onItsWay("first", 3, { state: "awaiting-checks", position: 1 }, { statusSince: at(4) }),
    onItsWay("just in", 4, undefined, { ...merged, statusSince: at(5) }),
    onItsWay("long in", 5, undefined, { ...merged, statusSince: "2026-12-28T09:00:00.000Z" }),
    onItsWay("elsewhere", 6, { state: "queued", position: 1 }, { baseBranch: "next" }),
    review("waits for the owner", { number: 7 }),
  ];
  const second = EnvironmentId.make("second computer");
  const queues = o8MergeQueuesOf(
    [
      ...loops.map((loop) => ({ environmentId: local, loop })),
      { environmentId: second, loop: loops[0]! },
    ],
    Date.parse(at(6)),
  );
  expect(
    queues.map(({ baseBranch, merges }) => [
      baseBranch,
      ...merges.map(({ loop, stage }) => `${loop.title}: ${stage}`),
    ]),
  ).toEqual([
    ["main", "just in: merged", "first: testing", "third: waits", "its checks: checks"],
    ["next", "elsewhere: waits"],
  ]);
});
