import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import { OrchestratorMcpFailure } from "@oper8/contracts/orchestratorMcp";

import * as Ledger from "../../../o8Ledger/ledger.ts";
import * as ThreadWorkspaceService from "../../../project/ThreadWorkspaceService.ts";
import { readThreadCosts } from "../../../usage/threadCostsRead.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { unavailable } from "../../threadAccess.ts";
import { O8Toolkit } from "./tools.ts";

// A refusal tells the agent what to fix; anything else stays generic.
const refused = <A, R>(effect: Effect.Effect<A, Ledger.LedgerRefusal, R>) =>
  effect.pipe(
    Effect.mapError(
      (refusal) =>
        new OrchestratorMcpFailure({ code: "invalid_request", message: refusal.message }),
    ),
  );

const callerThread = McpInvocationContext.McpInvocationContext.pipe(
  Effect.map((scope) =>
    scope.thread === undefined ? {} : { threadId: String(scope.thread.threadId) },
  ),
);

export const layer = McpToolAccess.toLayer(O8Toolkit, {
  o8_thread_move: McpToolAccess.writesThreads(
    (input) => [input.threadId],
    (input) =>
      Effect.gen(function* () {
        const workspaces = yield* ThreadWorkspaceService.ThreadWorkspaceService;
        const moved = yield* workspaces
          .moveWorkspace({
            threadId: input.threadId,
            target: { type: "project", projectId: input.projectId },
          })
          .pipe(
            Effect.mapError(
              (error) =>
                new OrchestratorMcpFailure({ code: "invalid_request", message: error.message }),
            ),
          );
        return { threadId: input.threadId, ...moved };
      }),
  ),
  o8_feature_list: McpToolAccess.reads(({ repoPath, status }) =>
    refused(
      Ledger.read(repoPath).pipe(
        Effect.map((ledger) => ({
          repository: ledger.repository,
          features: Ledger.sortFeatures(
            status === undefined
              ? ledger.features
              : ledger.features.filter((feature) => feature.status === status),
          ),
        })),
      ),
    ),
  ),
  o8_feature_add: McpToolAccess.actsAsCaller(({ repoPath, ...input }) =>
    refused(
      Ledger.change(repoPath, (ledger, { at, id }) =>
        Effect.succeed(Ledger.addFeature(ledger, { ...input, at, id: `f-${id}` })),
      ).pipe(Effect.map(({ feature }) => feature)),
    ),
  ),
  o8_feature_verify: McpToolAccess.actsAsCaller(
    ({ repoPath, featureId, blocked, status, evidence, command, exitCode, modelId }) =>
      Effect.gen(function* () {
        const thread = yield* callerThread;
        return yield* refused(
          Ledger.change(repoPath, (ledger, { at }) =>
            Ledger.verifyFeature(ledger, {
              featureId,
              blocked,
              verification: {
                at,
                status,
                evidence,
                ...(command === undefined ? {} : { command }),
                ...(exitCode === undefined ? {} : { exitCode }),
                ...(modelId === undefined ? {} : { modelId }),
                ...thread,
              },
            }),
          ).pipe(Effect.map(({ feature }) => feature)),
        );
      }),
  ),
  o8_problem_list: McpToolAccess.reads(({ repoPath, problemId, includeClosed }) =>
    refused(
      Ledger.read(repoPath).pipe(
        Effect.map((ledger) => ({
          repository: ledger.repository,
          problems: ledger.problems
            .filter((problem) =>
              problemId !== undefined
                ? problem.id === problemId
                : includeClosed === true || problem.status === "open",
            )
            .toSorted((left, right) => right.updatedAt.localeCompare(left.updatedAt)),
        })),
      ),
    ),
  ),
  o8_problem_record: McpToolAccess.actsAsCaller(({ repoPath, ...input }) =>
    Effect.gen(function* () {
      const thread = yield* callerThread;
      return yield* refused(
        Ledger.change(repoPath, (ledger, { at, id }) =>
          Ledger.recordProblem(ledger, { ...input, ...thread, at, id: `p-${id}` }),
        ).pipe(Effect.map(({ problem }) => problem)),
      );
    }),
  ),
  o8_problem_update: McpToolAccess.actsAsCaller(({ repoPath, ...input }) =>
    Effect.gen(function* () {
      const thread = yield* callerThread;
      return yield* refused(
        Ledger.change(repoPath, (ledger, { at }) =>
          Ledger.updateProblem(ledger, { ...input, ...thread, at }),
        ).pipe(Effect.map(({ problem }) => problem)),
      );
    }),
  ),
  o8_harness_status: McpToolAccess.reads(({ repoPath, componentKey, modelId }) =>
    refused(
      Ledger.read(repoPath).pipe(
        Effect.map((ledger) => ({
          repository: ledger.repository,
          components: Ledger.componentStatuses(ledger, { componentKey, modelId }),
        })),
      ),
    ),
  ),
  o8_harness_measure: McpToolAccess.actsAsCaller(({ repoPath, ...measurement }) =>
    refused(
      Ledger.change(repoPath, (ledger, { at }) => {
        const next = { ...ledger, measurements: [...ledger.measurements, { at, ...measurement }] };
        return Effect.succeed({
          ledger: next,
          status: Ledger.componentStatuses(next, measurement)[0]!,
        });
      }).pipe(Effect.map(({ status }) => status)),
    ),
  ),
  o8_harness_transition: McpToolAccess.actsAsCaller(({ repoPath, ...transition }) =>
    refused(
      Ledger.change(repoPath, (ledger, { at }) =>
        Ledger.transitionComponent(ledger, { at, ...transition }),
      ).pipe(Effect.map(({ status }) => status)),
    ),
  ),
  o8_status: McpToolAccess.reads(({ top }) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const now = yield* DateTime.now;
      const sinceTime = DateTime.formatIso(DateTime.subtract(now, { hours: 24 }));
      const [everything, day] = yield* Effect.all([
        // The caller's own total covers its whole life, not only today.
        scope.thread === undefined ? Effect.succeed(null) : readThreadCosts({}),
        readThreadCosts({ sinceTime }),
      ]).pipe(Effect.mapError(() => unavailable()));
      const callerId = scope.thread?.threadId;
      return {
        thisThread: everything?.rows.find((row) => row.threadId === callerId) ?? null,
        last24Hours: {
          totalCostUsd: day.totalCostUsd,
          threadCount: day.threadCount,
          top: day.rows.slice(0, top ?? 5),
        },
        notes:
          "Repo notes are in o8.md at the main checkout (the first path of `git worktree list`). Read them before starting and reply inline under a note.",
        pricing:
          "Costs are list prices for the tokens each turn reported. A subscription plan is billed differently, so read them as the size of the work, not an invoice.",
      };
    }),
  ),
});
