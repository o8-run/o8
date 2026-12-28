// oxlint-disable effecttsgo/global-json-in-effect -- The answer is a plain object of strings.
import { CommandId, MessageId, ProjectId, ThreadId } from "@oper8/contracts/baseSchemas";
import { randomUuidV4 } from "@oper8/provider-core/server/randomUuid";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as CanvasMcpTools from "../o8Canvas/CanvasMcpTools.ts";
import * as CanvasService from "../o8Canvas/CanvasService.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ThreadLaunch from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import { forkParked } from "../serverActivation.ts";
import { brain } from "./symonBrain.ts";
import { setUpCanvas } from "./symonCanvas.ts";
import { callSymonMcp, describeSymonMcp, readSymonMcpServers } from "./symonMcp.ts";

/** One thing Symon asked this app to do with its threads. The brain holds it until answered. */
const Job = Schema.Struct({
  id: Schema.String.check(Schema.isPattern(/^[A-Za-z0-9-]{8,64}$/)),
  action: Schema.Literals([
    "threads",
    "read",
    "send",
    "start",
    "canvas",
    "mcp_servers",
    "mcp_call",
  ]),
  threadId: Schema.optional(Schema.String),
  project: Schema.optional(Schema.String),
  title: Schema.optional(Schema.String),
  text: Schema.optional(Schema.String),
  count: Schema.optional(Schema.Number),
  server: Schema.optional(Schema.String),
  tool: Schema.optional(Schema.String),
  arguments: Schema.optional(Schema.String),
});
type Job = typeof Job.Type;
/** The app's own tools, listed to Symon beside the MCP servers on this computer. */
const OWN_SERVER = "oper8";
const CANVAS_TOOL = "canvas";
const decodeCanvas = Schema.decodeUnknownEffect(Schema.fromJsonString(CanvasMcpTools.Parameters));
const decodeJobs = Schema.decodeUnknownEffect(Schema.Array(Job));

const LISTED = 25;
const READ_DEFAULT = 6;
const READ_MOST = 20;
const MESSAGE_CHARS = 1500;
const RETRY_AFTER = Duration.seconds(60);

const clip = (text: string, most: number) => {
  const flat = text.trim();
  return flat.length > most ? `${flat.slice(0, most)}…` : flat;
};
const oneLine = (text: string, most: number) => clip(text.replace(/\s+/g, " "), most);

export class JobRefused extends Schema.TaggedError<JobRefused>()("JobRefused", {
  message: Schema.String,
}) {}
const refuse = (message: string) => Effect.fail(new JobRefused({ message }));

const makeRun = Effect.gen(function* () {
  const threads = yield* ThreadManagement.ThreadManagementService;
  const launcher = yield* ThreadLaunch.ThreadLaunchService;
  const projects = yield* ProjectStore.ProjectStoreV2;
  const canvas = yield* CanvasService.CanvasService;

  const active = Effect.gen(function* () {
    const snapshot = yield* threads.getShellSnapshot({ location: "active" });
    return snapshot.threads.toSorted(
      (a, b) => b.updatedAt.epochMilliseconds - a.updatedAt.epochMilliseconds,
    );
  });

  const list = Effect.gen(function* () {
    const shells = yield* active;
    const titles = new Map(
      (yield* projects.listShells()).map((project) => [project.id, project.title]),
    );
    if (shells.length === 0) return "No open threads.";
    return shells
      .slice(0, LISTED)
      .map((shell) =>
        [
          shell.id,
          titles.get(shell.projectId) ?? "No project",
          oneLine(shell.title, 80),
          shell.pendingRuntimeRequest === null ? shell.status : "waiting on the owner",
          oneLine(shell.latestVisibleMessage?.text ?? "", 160),
        ].join(" | "),
      )
      .join("\n");
  });

  // His voice can ask twice in one breath, and each setup is many moves.
  const oneSetupAtATime = yield* Semaphore.make(1);
  const setUp = Effect.fn("symonJobs.setUp")(function* (job: Job) {
    const titles = new Map(
      (yield* projects.listShells()).map((project) => [project.id, project.title]),
    );
    const chats = (yield* active).map((shell) => ({
      id: shell.id,
      title: oneLine(shell.title, 1000),
      project: titles.get(shell.projectId) ?? "",
    }));
    const { ok, text } = yield* setUpCanvas(job.text ?? "{}", chats, canvas.run);
    return ok ? text : yield* refuse(text);
  }, oneSetupAtATime.withPermits(1));

  const read = Effect.fn("symonJobs.read")(function* (job: Job) {
    if (!job.threadId) return yield* refuse("read needs threadId.");
    const projection = yield* threads.getThreadProjection(ThreadId.make(job.threadId));
    const count = Math.min(READ_MOST, Math.max(1, Math.trunc(job.count ?? READ_DEFAULT)));
    const shown = projection.messages
      .filter((message) => message.role !== "system" && message.text.trim().length > 0)
      .slice(-count)
      .map((message) => `${message.role}: ${clip(message.text, MESSAGE_CHARS)}`);
    return [projection.thread.title, ...shown].join("\n\n");
  });

  const send = Effect.fn("symonJobs.send")(function* (job: Job) {
    if (!job.threadId || !job.text?.trim()) return yield* refuse("send needs threadId and text.");
    const threadId = ThreadId.make(job.threadId);
    const shell = yield* threads.getThreadShell(threadId);
    if (shell === null) return yield* refuse("No thread has that id.");
    const sent = yield* threads.sendToThread({
      projectId: shell.projectId,
      commandId: CommandId.make(`symon-job:${job.id}`),
      threadId,
      messageId: MessageId.make(`symon-job-message:${job.id}`),
      text: job.text,
      attachments: [],
      mode: "auto",
      createdBy: "agent",
      creationSource: "server",
    });
    return `Message ${sent.delivery} in "${oneLine(shell.title, 80)}".`;
  });

  const start = Effect.fn("symonJobs.start")(function* (job: Job) {
    if (!job.project?.trim() || !job.text?.trim())
      return yield* refuse("start needs project and text.");
    const wanted = job.project.trim().toLowerCase();
    const listed = yield* projects.listShells();
    const project =
      listed.find((candidate) => candidate.title.toLowerCase() === wanted) ??
      listed.find((candidate) => candidate.title.toLowerCase().includes(wanted));
    if (project === undefined)
      return yield* refuse(
        `No project is named that. Projects: ${listed.map((candidate) => candidate.title).join(", ")}.`,
      );
    // A new thread runs the way the owner last ran one in that project.
    const last = (yield* active).find((shell) => shell.projectId === project.id);
    const modelSelection = last?.modelSelection ?? project.defaultModelSelection;
    if (modelSelection === null)
      return yield* refuse("That project has no thread yet to copy the model from.");
    const launched = yield* launcher.launch({
      commandId: CommandId.make(`symon-job:${job.id}`),
      projectId: ProjectId.make(project.id),
      title: oneLine(job.title?.trim() || job.text, 80),
      titleRenamed: Boolean(job.title?.trim()),
      modelSelection,
      runtimeMode: last?.runtimeMode ?? "approval-required",
      interactionMode: last?.interactionMode ?? "default",
      workspaceStrategy: { type: "root" },
      initialMessage: {
        messageId: MessageId.make(`symon-job-message:${job.id}`),
        text: job.text,
        attachments: [],
      },
      createdBy: "agent",
      creationSource: "server",
    });
    return `Started thread ${launched.threadId} in ${project.title}.`;
  });

  const arrange = Effect.fn("symonJobs.arrange")(function* (job: Job) {
    if (job.tool !== CANVAS_TOOL)
      return yield* refuse(`${OWN_SERVER} has one tool here, ${CANVAS_TOOL}.`);
    const shown = yield* decodeCanvas(job.arguments ?? "{}").pipe(
      Effect.mapError((error) => new JobRefused({ message: oneLine(error.message, 600) })),
      Effect.flatMap((input) => CanvasMcpTools.arrangeCanvas(null, input)),
      Effect.provideService(CanvasService.CanvasService, canvas),
      Effect.provideService(ThreadManagement.ThreadManagementService, threads),
      Effect.catchTags({
        OrchestratorMcpFailure: (error) => refuse(error.message),
      }),
    );
    return JSON.stringify(shown);
  });

  return Effect.fn("symonJobs.run")(function* (job: Job) {
    switch (job.action) {
      case "threads":
        return yield* list;
      case "read":
        return yield* read(job);
      case "send":
        return yield* send(job);
      case "start":
        return yield* start(job);
      case "canvas":
        return yield* setUp(job);
      case "mcp_servers":
        if (job.server === OWN_SERVER) return CanvasMcpTools.describeForSymon();
        return yield* Effect.promise(() =>
          describeSymonMcp(readSymonMcpServers(), job.server),
        ).pipe(
          Effect.map((listed) =>
            job.server === undefined ? `${OWN_SERVER}: ${CANVAS_TOOL}\n${listed}` : listed,
          ),
        );
      case "mcp_call": {
        if (!job.server || !job.tool) return yield* refuse("mcp_call needs server and tool.");
        const { server, tool } = job;
        if (server === OWN_SERVER) return yield* arrange(job);
        const done = yield* Effect.promise(() =>
          callSymonMcp(readSymonMcpServers(), server, tool, job.arguments ?? "{}"),
        );
        return done.ok ? done.text : yield* refuse(done.text);
      }
    }
  });
});

/** What a voice call may do here without the brain: never the MCP actions, which the brain gates. */
export type QuickJob = Omit<Job, "id" | "action" | "server" | "tool" | "arguments"> & {
  readonly action: "threads" | "read" | "send" | "start" | "canvas";
};

/** The same thread work, answered at once for a voice call. */
export class SymonThreads extends Context.Service<
  SymonThreads,
  { readonly run: (job: QuickJob) => Effect.Effect<string, JobRefused> }
>()("oper8/speech/symonJobs/SymonThreads") {}

/**
 * Lets Symon see, read, message and start threads here. The brain cannot reach this machine,
 * so this asks it for work: the request waits on its computer until a job arrives or it times out.
 */
export const layer = Layer.effect(
  SymonThreads,
  Effect.gen(function* () {
    const runJob = yield* makeRun;
    const once = Effect.gen(function* () {
      const jobs = yield* brain("oper8-jobs", []).pipe(Effect.flatMap(decodeJobs));
      for (const job of jobs) {
        const answer = yield* runJob(job).pipe(
          Effect.map((text) => ({ ok: true, text })),
          Effect.catchTags({
            JobRefused: (error) => Effect.succeed({ ok: false, text: error.message }),
          }),
          Effect.catchCause(() => Effect.succeed({ ok: false, text: "oper8 could not do that." })),
        );
        yield* brain("oper8-job-done", [], JSON.stringify({ id: job.id, ...answer }));
      }
    });
    // An unreachable box, or a brain without this command yet, is tried again later.
    yield* forkParked(
      Effect.forever(once.pipe(Effect.catchCause(() => Effect.sleep(RETRY_AFTER)))),
    );
    const isRefused = Schema.is(JobRefused);
    return SymonThreads.of({
      run: Effect.fn("SymonThreads.run")(function* (job: QuickJob) {
        const id = yield* randomUuidV4;
        return yield* runJob({ ...job, id }).pipe(
          Effect.mapError((error) =>
            isRefused(error) ? error : new JobRefused({ message: "oper8 could not do that." }),
          ),
        );
      }),
    });
  }),
);
