import { ProjectId, ThreadId } from "@oper8/contracts/baseSchemas";
import { OrchestratorMcpFailure } from "@oper8/contracts/orchestratorMcp";
import { ThreadCostRow } from "@oper8/contracts/usage";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";

import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import * as ServerConfig from "../../../config.ts";
import * as Ledger from "../../../o8Ledger/ledger.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ThreadWorkspaceService from "../../../project/ThreadWorkspaceService.ts";
import * as UsageService from "../../../usage/UsageService.ts";
import * as GitVcsDriver from "../../../vcs/GitVcsDriver.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const O8StatusTool = Tool.make("o8_status", {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    UsageService.UsageService,
    SqlClient.SqlClient,
  ],
  description:
    "oper8's one-call status: what this thread has cost, what the last 24 hours cost across threads (dearest first), and where the repo's notes live. Call it when asked about cost or spend, or to orient at the start of work.",
  parameters: Schema.Struct({
    top: Schema.optionalKey(
      Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 25 })).annotate({
        description: "How many threads to list. Default 5.",
      }),
    ),
  }),
  success: Schema.Struct({
    thisThread: Schema.NullOr(ThreadCostRow),
    last24Hours: Schema.Struct({
      totalCostUsd: Schema.Number,
      threadCount: Schema.Number,
      top: Schema.Array(ThreadCostRow),
    }),
    notes: Schema.String,
    pricing: Schema.String,
  }),
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);

const ledgerDependencies = [
  McpInvocationContext.McpInvocationContext,
  ThreadManagementService.ThreadManagementService,
  FileSystem.FileSystem,
  Path.Path,
  GitVcsDriver.GitVcsDriver,
  ServerConfig.ServerConfig,
];

const repoPath = Schema.String.annotate({
  description: "Any path inside the repository. Its worktrees share one ledger.",
});
const text = (max: number, description: string) =>
  Schema.String.check(Schema.isMaxLength(max)).annotate({ description });
const command = Schema.Array(Schema.String).check(Schema.isMaxLength(32));

const ledgerTool = <
  const Name extends string,
  P extends Schema.Struct.Fields,
  S extends Schema.Top,
>(
  name: Name,
  description: string,
  parameters: P,
  success: S,
) =>
  Tool.make(name, {
    failure: OrchestratorMcpFailure,
    failureMode: "return" as const,
    dependencies: ledgerDependencies,
    description,
    parameters: Schema.Struct({ repoPath, ...parameters }),
    success,
  });

const FeatureListTool = ledgerTool(
  "o8_feature_list",
  "List the repository's feature checklist: failing first, then blocked, then passing, most urgent first. A feature passes only when a check with proof says so.",
  { status: Schema.optionalKey(Ledger.FeatureStatus) },
  Schema.Struct({ repository: Schema.String, features: Schema.Array(Ledger.Feature) }),
)
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);

const FeatureAddTool = ledgerTool(
  "o8_feature_add",
  "Add a feature to the repository's checklist. It starts failing until a check with proof passes it.",
  {
    title: text(300, "What the feature does, as the user would see it."),
    description: Schema.optionalKey(text(10000, "Details and acceptance criteria.")),
    priority: Schema.optionalKey(
      Schema.Number.annotate({ description: "Lower is more urgent. Default 100." }),
    ),
    verificationCommand: Schema.optionalKey(
      command.annotate({ description: "The command whose output proves it works." }),
    ),
  },
  Ledger.Feature,
)
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  // Each records the calling thread, so only threads are offered it.
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const FeatureVerifyTool = ledgerTool(
  "o8_feature_verify",
  "Record a check of a feature with its proof, the output that shows the result. Passed marks it passing, failed marks it failing, skipped leaves it. This records a check you ran; it runs nothing.",
  {
    featureId: Schema.String,
    status: Ledger.VerificationStatus,
    evidence: text(50000, "The output that shows the result. Required."),
    command: Schema.optionalKey(command),
    exitCode: Schema.optionalKey(Schema.Number),
    modelId: Schema.optionalKey(Schema.String),
    blocked: Schema.optionalKey(
      Schema.Boolean.annotate({ description: "Mark it blocked on something outside the work." }),
    ),
  },
  Ledger.Feature,
)
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  // Each records the calling thread, so only threads are offered it.
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const ProblemListTool = ledgerTool(
  "o8_problem_list",
  "List the repository's recurring problems with every occurrence, remedy tried and closure. Read it before fixing a bug that may have come up before.",
  {
    problemId: Schema.optionalKey(Schema.String),
    includeClosed: Schema.optionalKey(
      Schema.Boolean.annotate({ description: "Include fixed, verified and wontfix ones." }),
    ),
  },
  Schema.Struct({ repository: Schema.String, problems: Schema.Array(Ledger.Problem) }),
)
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);

const ProblemRecordTool = ledgerTool(
  "o8_problem_record",
  "Record a problem with its evidence. Pass problemId when it is one that came back: that adds an occurrence and reopens it. Otherwise pass a title and the symptom to open a new one.",
  {
    problemId: Schema.optionalKey(Schema.String),
    title: Schema.optionalKey(text(300, "A short name for the problem.")),
    symptom: Schema.optionalKey(text(5000, "What goes wrong, as observed.")),
    evidence: text(50000, "The log, error or output from this occurrence."),
  },
  Ledger.Problem,
)
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  // Each records the calling thread, so only threads are offered it.
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const ProblemUpdateTool = ledgerTool(
  "o8_problem_update",
  "Add a remedy tried and its outcome, close the problem, or both. Fixed and verified closes take proof; verified means a later check showed the symptom gone.",
  {
    problemId: Schema.String,
    remedy: Schema.optionalKey(
      Schema.Struct({
        description: text(5000, "What was changed."),
        outcome: Ledger.RemedyOutcome,
      }),
    ),
    close: Schema.optionalKey(
      Schema.Struct({
        status: Schema.Literals(["fixed", "verified", "wontfix"]),
        evidence: text(50000, "What shows the symptom is gone, or why it won't be fixed."),
      }),
    ),
  },
  Ledger.Problem,
)
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  // Each records the calling thread, so only threads are offered it.
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const HarnessStatusTool = ledgerTool(
  "o8_harness_status",
  "Whether each harness component (a prompt section, skill, tool or rule) lifts a model's score: lifecycle, samples, sample-weighted lift and what to do next.",
  {
    componentKey: Schema.optionalKey(Schema.String),
    modelId: Schema.optionalKey(Schema.String),
  },
  Schema.Struct({ repository: Schema.String, components: Schema.Array(Ledger.ComponentStatus) }),
)
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);

const HarnessMeasureTool = ledgerTool(
  "o8_harness_measure",
  "Record a paired benchmark for one component and model: the score without it and with it over the same samples. Recording never changes its lifecycle.",
  {
    componentKey: Schema.String,
    modelId: Schema.String,
    baselineScore: Schema.Number,
    enabledScore: Schema.Number,
    sampleCount: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
    evidence: Schema.optionalKey(text(50000, "The run, its tasks and where the results are.")),
  },
  Ledger.ComponentStatus,
)
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  // Each records the calling thread, so only threads are offered it.
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const HarnessTransitionTool = ledgerTool(
  "o8_harness_transition",
  `Move a component's lifecycle for one model. Retiring needs shadow_only first and ${Ledger.EVIDENCE_SAMPLES}+ samples with no lift.`,
  {
    componentKey: Schema.String,
    modelId: Schema.String,
    lifecycle: Ledger.Lifecycle,
    reason: text(2000, "Why, citing the measurements."),
  },
  Ledger.ComponentStatus,
)
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  // Each records the calling thread, so only threads are offered it.
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

// The sidebar's "Move to project", for agents.
const ThreadMoveTool = Tool.make("o8_thread_move", {
  description:
    "Move a thread into another project. Its history stays; its next turn runs in that project's folder. Refused while it is working.",
  parameters: Schema.Struct({ threadId: ThreadId, projectId: ProjectId }),
  success: Schema.Struct({ threadId: ThreadId, projectId: ProjectId, cwd: Schema.String }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    ThreadWorkspaceService.ThreadWorkspaceService,
  ],
})
  .annotate(Tool.Title, "Move a thread to a project")
  .annotate(Tool.Destructive, true)
  .annotate(Tool.Idempotent, true);

export const O8Toolkit = Toolkit.make(
  ThreadMoveTool,
  O8StatusTool,
  FeatureListTool,
  FeatureAddTool,
  FeatureVerifyTool,
  ProblemListTool,
  ProblemRecordTool,
  ProblemUpdateTool,
  HarnessStatusTool,
  HarnessMeasureTool,
  HarnessTransitionTool,
);
