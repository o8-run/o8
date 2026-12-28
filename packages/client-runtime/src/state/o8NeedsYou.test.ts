import { EnvironmentId, ProjectId, RuntimeRequestId, ThreadId } from "@oper8/contracts/baseSchemas";
import type { ScopedThreadRef } from "@oper8/contracts/environment";
import type { O8JobLineState } from "@oper8/contracts/o8JobLine";
import type { O8ReviewLoop, O8ReviewLoopState } from "@oper8/contracts/o8ReviewLoop";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { expect, it, vi } from "vite-plus/test";

import { dismissedO8ReviewsAtom, withO8ReviewDismissed } from "../o8Reviews.ts";
import { threadKey } from "./entities.ts";
import { presentThreadShell } from "./models.ts";
import { createO8NeedsAtom } from "./o8NeedsYou.ts";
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
            : need.title,
      );
  expect(listed()).toEqual(["child", "asks", "job, 1 behind", "ready", "stopped"]);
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
