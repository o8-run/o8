import { GitRefName, ThreadId } from "@oper8/contracts/baseSchemas";
import type { ModelSelection } from "@oper8/contracts/modelSelection";
import {
  O8Job,
  type O8JobLine,
  type O8JobLineAfter,
  type O8JobLineError,
  O8JobTask,
} from "@oper8/contracts/o8JobLine";
import { OrchestratorMcpFailure } from "@oper8/contracts/orchestratorMcp";
import { ProviderInstanceId } from "@oper8/contracts/providerInstance";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";

import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../mcp/McpToolAccess.ts";
import * as OrchestrationMcp from "../mcp/OrchestratorMcpService.ts";
import { unavailable } from "../mcp/threadAccess.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import { sourceControlDefinitions } from "../sourceControl/sourceControlDefinitions.ts";
import * as JobLineService from "./JobLineService.ts";

const JobId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(100));

const Model = Schema.Struct({
  model: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)),
  provider: Schema.optionalKey(
    ProviderInstanceId.annotate({ description: "Provider instance id. Default: yours." }),
  ),
}).annotate({ description: "Default: your own model." });

const Line = Schema.Struct({
  paused: Schema.Boolean,
  jobs: Schema.Array(
    Schema.Struct({
      id: O8Job.fields.id,
      task: Schema.String,
      status: O8Job.fields.status,
      doing: O8Job.fields.doing,
      stopped: O8Job.fields.stopped,
      threadId: O8Job.fields.threadId,
      pullRequest: Schema.NullOr(Schema.String),
    }),
  ),
});

const shown = (line: O8JobLine): typeof Line.Type => ({
  paused: line.paused,
  jobs: line.jobs.map((job) => ({
    id: job.id,
    task: job.task,
    status: job.status,
    doing: job.doing,
    stopped: job.stopped,
    threadId: job.threadId,
    pullRequest: job.pullRequest?.url ?? null,
  })),
});

const common = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    ProviderRegistry.ProviderRegistry,
    JobLineService.JobLineService,
  ],
  success: Line,
};

const ReadTool = Tool.make("o8_line_read", {
  ...common,
  description:
    "Read this project's line of jobs: what runs, what waits, and why it stopped. Each job runs in its own chat and checkout, and the next starts by itself once the one before it has merged.",
  parameters: Tool.EmptyParams,
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const AddTool = Tool.make("o8_line_add", {
  ...common,
  description:
    'Add jobs to the end of this project\'s line, in order. Use it when the person wants work to run one after another, such as "line these up" or "start this after that merges". An empty line starts its first job at once, unless `after` names work to wait for.',
  parameters: Schema.Struct({
    jobs: Schema.Array(
      Schema.Struct({
        task: O8JobTask.annotate({
          description: "The whole brief: the job's agent sees nothing of this chat.",
        }),
        model: Schema.optionalKey(Model),
      }),
    ).check(Schema.isMinLength(1), Schema.isMaxLength(50)),
    after: Schema.optionalKey(
      Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(2000)).annotate({
        description:
          'Wait for this to merge first: "this" for your own chat, a thread id, or a pull request URL.',
      }),
    ),
    base: Schema.optionalKey(
      GitRefName.annotate({
        description: "Branch to start from and merge into. Default: the repository's main branch.",
      }),
    ),
  }),
})
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const ChangeTool = Tool.make("o8_line_change", {
  ...common,
  description: "Rewrite, move or re-model a job that has not started.",
  parameters: Schema.Struct({
    jobId: JobId,
    task: Schema.optionalKey(O8JobTask),
    model: Schema.optionalKey(Model),
    before: Schema.optionalKey(
      Schema.NullOr(JobId).annotate({
        description: "Move it in front of this waiting job; null moves it to the end.",
      }),
    ),
  }),
})
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const RemoveTool = Tool.make("o8_line_remove", {
  ...common,
  description:
    "Remove a job that has not started. Only the person can skip, retry, pause or end the line.",
  parameters: Schema.Struct({ jobId: JobId }),
})
  .annotate(Tool.Destructive, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const O8JobLineToolkit = Toolkit.make(ReadTool, AddTool, ChangeTool, RemoveTool);

const invalid = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });
const asFailure = (error: O8JobLineError) => invalid(error.message);

const callingThread = Effect.gen(function* () {
  const scope = yield* McpInvocationContext.McpInvocationContext;
  const { thread } = yield* McpInvocationContext.requireThreadScope(scope, "This tool");
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const shell = yield* threads.getThreadShell(thread.threadId).pipe(Effect.mapError(unavailable));
  return shell ?? (yield* invalid("The calling thread is no longer here."));
});

/** A model the caller named, which has to exist, since the job may start hours from now. */
const pickModel = Effect.fn("JobLineMcpTools.pickModel")(function* (
  picked: typeof Model.Type | undefined,
  own: ModelSelection,
) {
  if (picked === undefined) return own;
  const instanceId = picked.provider ?? own.instanceId;
  if (instanceId === own.instanceId && picked.model === own.model) return own;
  const registry = yield* ProviderRegistry.ProviderRegistry;
  const provider = (yield* registry.getProviders).find(
    (candidate) => candidate.instanceId === instanceId,
  );
  if (provider === undefined) return yield* invalid(`There is no provider ${instanceId} here.`);
  yield* OrchestrationMcp.requireAdvertisedModel(provider, picked.model);
  return { instanceId, model: picked.model } satisfies ModelSelection;
});

const parseAfter = (
  after: string,
  self: ThreadId,
): Effect.Effect<O8JobLineAfter, OrchestratorMcpFailure> => {
  const value = after.trim();
  if (value === "this") return Effect.succeed({ threadId: self });
  const pullRequest = sourceControlDefinitions.parseChangeRequestUrl(value)?.link;
  if (pullRequest !== undefined) {
    const { host, repository, number } = pullRequest;
    return Effect.succeed({ pullRequest: { host, repository, number } });
  }
  return /^https?:/.test(value)
    ? Effect.fail(invalid("That is not a pull request link."))
    : Effect.succeed({ threadId: ThreadId.make(value) });
};

// A job is a new chat that works on its own, so adding or rewriting one needs what starting a
// chat needs, and the job may do no more than its caller.
const asStarter = () => ({ interactionMode: "default" as const });
const NOT_LINKED = { refused: "line up jobs here" };

export const layerHandlers = McpToolAccess.toLayer(O8JobLineToolkit, {
  o8_line_read: McpToolAccess.reads(() =>
    Effect.gen(function* () {
      const { projectId } = yield* callingThread;
      return shown(yield* (yield* JobLineService.JobLineService).lineOf(projectId));
    }),
  ),
  o8_line_add: McpToolAccess.startsThreads(
    asStarter,
    (input, { runtimeMode }) =>
      Effect.gen(function* () {
        const self = yield* callingThread;
        const jobs = yield* Effect.forEach(input.jobs, (job) =>
          Effect.map(pickModel(job.model, self.modelSelection), (model) => ({
            task: job.task,
            model,
          })),
        );
        const after =
          input.after === undefined ? undefined : yield* parseAfter(input.after, self.id);
        const service = yield* JobLineService.JobLineService;
        const line = yield* service
          .add(
            {
              projectId: self.projectId,
              jobs,
              ...(after === undefined ? {} : { after }),
              ...(input.base === undefined ? {} : { base: input.base }),
            },
            { type: "agent", runtimeMode },
          )
          .pipe(Effect.mapError(asFailure));
        return shown(line);
      }),
    NOT_LINKED,
  ),
  o8_line_change: McpToolAccess.startsThreads(
    asStarter,
    ({ jobId, task, model, before }, { runtimeMode }) =>
      Effect.gen(function* () {
        const self = yield* callingThread;
        const service = yield* JobLineService.JobLineService;
        const line = yield* service
          .change(
            {
              projectId: self.projectId,
              jobId,
              ...(task === undefined ? {} : { task }),
              ...(model === undefined
                ? {}
                : { model: yield* pickModel(model, self.modelSelection) }),
              ...(before === undefined ? {} : { before }),
            },
            { type: "agent", runtimeMode },
          )
          .pipe(Effect.mapError(asFailure));
        return shown(line);
      }),
    NOT_LINKED,
  ),
  o8_line_remove: McpToolAccess.startsThreads(
    asStarter,
    ({ jobId }) =>
      Effect.gen(function* () {
        const { projectId } = yield* callingThread;
        const service = yield* JobLineService.JobLineService;
        return shown(yield* service.remove({ projectId, jobId }).pipe(Effect.mapError(asFailure)));
      }),
    NOT_LINKED,
  ),
});
