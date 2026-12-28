/**
 * oper8's line of jobs. A project's jobs run one at a time, each in a chat and checkout of its
 * own, and the next one starts from the newest code once the one before it has merged. The line
 * never passes over a job by itself: one that ends any other way stops it, and says why.
 */
import {
  CommandId,
  GitRefName,
  MessageId,
  type ProjectId,
  ThreadId,
} from "@oper8/contracts/baseSchemas";
import {
  currentO8Job,
  isO8JobEnded,
  type O8Job,
  type O8JobLine,
  type O8JobLineAddInput,
  type O8JobLineAfter,
  type O8JobLineChangeInput,
  O8JobLineError,
  type O8JobLineRemoveInput,
  type O8JobLineState,
  type O8JobLineSteerInput,
  type O8JobPullRequest,
  type O8JobStopReason,
} from "@oper8/contracts/o8JobLine";
import type { OrchestrationV2ThreadShell } from "@oper8/contracts/orchestrationV2";
import type { RuntimeMode } from "@oper8/contracts/providerPolicy";
import { makeDrainableWorker } from "@oper8/shared/DrainableWorker";
import { replaceHiddenModel } from "@oper8/shared/listedModels";
import { resolveProjectSettings } from "@oper8/shared/projectSettings";
import { resolveNewThreadModelSelection } from "@oper8/shared/usageLimits";
import { randomUuidV4 } from "@oper8/provider-core/server/randomUuid";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import {
  providerOptionDescriptors,
  runtimeModeRank,
  withoutAgentModePicks,
} from "../mcp/delegatedTaskModes.ts";
import { describe } from "../o8ReviewLoop/reviewLoopRules.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ThreadLaunch from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as PullRequestService from "../pullRequest/PullRequestService.ts";
import { forkParked } from "../serverActivation.ts";
import * as ServerSettings from "../serverSettings.ts";
import {
  normalizeThreadPullRequestKey,
  threadPullRequestKeysEqual,
  visibleThreadPullRequests,
} from "../sourceControl/threadPullRequests.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import {
  jobIdsOf,
  type JobPull,
  jobPrompt,
  jobTitleOf,
  judgeJob,
  moveJob,
  trimEnded,
  updateJob,
  updateLine,
} from "./jobLineRules.ts";
import { makeJobLineStore } from "./jobLineStore.ts";

/** Failed starts are counted, not timed, so a sleeping computer uses none of them up. */
const MAX_TRIES = 10;
const CHECK_EVERY = "1 minute";
/** A stopped line goes on by itself when its pull request is merged or its chat works again. */
const STOPPED_CHECK_EVERY = "10 minutes";
const MAX_WAITING = 50;

/** Who asked. An agent's jobs may do no more than that agent could. */
export type JobLineActor =
  | { readonly type: "user" }
  | { readonly type: "agent"; readonly runtimeMode: RuntimeMode };

const OWNER: JobLineActor = { type: "user" };

export class JobLineService extends Context.Service<
  JobLineService,
  {
    readonly subscribe: Stream.Stream<O8JobLineState>;
    readonly lineOf: (projectId: ProjectId) => Effect.Effect<O8JobLine>;
    readonly add: (
      input: O8JobLineAddInput,
      actor?: JobLineActor,
    ) => Effect.Effect<O8JobLine, O8JobLineError>;
    readonly change: (
      input: O8JobLineChangeInput,
      actor?: JobLineActor,
    ) => Effect.Effect<O8JobLine, O8JobLineError>;
    readonly remove: (input: O8JobLineRemoveInput) => Effect.Effect<O8JobLine, O8JobLineError>;
    /** The owner's choices about a line: pause, carry on, try again, skip, or end it. */
    readonly steer: (input: O8JobLineSteerInput) => Effect.Effect<O8JobLine, O8JobLineError>;
    /** Looks at every line now; for tests and the timer. */
    readonly check: Effect.Effect<void>;
  }
>()("oper8/o8JobLine/JobLineService") {}

const refuse = (message: string) => new O8JobLineError({ message });
const isRefusal = Schema.is(O8JobLineError);
const asRefusal = (cause: unknown) => (isRefusal(cause) ? cause : refuse(describe(cause)));

/** Why a job could not start. A `final` reason stays true however often it is tried. */
class StartFailed extends Schema.TaggedError<StartFailed>()("O8JobStartFailed", {
  detail: Schema.String,
  final: Schema.Boolean,
}) {}

const startFailed = (detail: string, final = false) => new StartFailed({ detail, final });
const asStartFailed = (cause: unknown) => startFailed(describe(cause));

const emptyLine = (projectId: ProjectId): O8JobLine => ({
  projectId,
  paused: false,
  base: null,
  mergedSha: null,
  jobs: [],
});

const lineIn = (state: O8JobLineState, projectId: ProjectId): O8JobLine =>
  state.lines.find((line) => line.projectId === projectId) ?? emptyLine(projectId);

const make = Effect.gen(function* () {
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const store = yield* makeJobLineStore(stateDir);
  const engine = yield* Orchestrator.OrchestratorV2;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const launches = yield* ThreadLaunch.ThreadLaunchService;
  const pullRequests = yield* PullRequestService.PullRequestService;
  const projects = yield* ProjectService.ProjectService;
  const providers = yield* ProviderRegistry.ProviderRegistry;
  const settings = yield* ServerSettings.ServerSettingsService;
  const git = yield* GitVcsDriver.GitVcsDriver;

  const nowIso = Effect.map(DateTime.now, DateTime.formatIso);

  const lineOf = (projectId: ProjectId) =>
    Effect.map(store.get, (state) => lineIn(state, projectId));

  /** Changes one line and returns it as saved. */
  const modifyLine = Effect.fn("O8JobLine.modifyLine")(function* (
    projectId: ProjectId,
    change: (line: O8JobLine) => Effect.Effect<O8JobLine, O8JobLineError>,
  ) {
    yield* store
      .modify((state) => {
        const line = lineIn(state, projectId);
        return change(line).pipe(
          Effect.map((next) =>
            next === line ? state : { lines: updateLine(state.lines, trimEnded(next)) },
          ),
        );
      })
      .pipe(
        Effect.mapError((cause) =>
          isRefusal(cause) ? cause : refuse(`The line could not be saved: ${describe(cause)}`),
        ),
      );
    return yield* lineOf(projectId);
  });

  /** Changes the job a look began with, unless someone moved it on in the meantime. */
  const settleJob = (
    projectId: ProjectId,
    seen: O8Job,
    change: Partial<O8Job>,
    lineChange: Partial<Pick<O8JobLine, "base" | "mergedSha">> = {},
  ) =>
    modifyLine(projectId, (line) => {
      const job = line.jobs.find((candidate) => candidate.id === seen.id);
      return Effect.succeed(
        job === undefined || job.status !== seen.status || job.attempt !== seen.attempt
          ? line
          : { ...updateJob(line, seen.id, change), ...lineChange },
      );
    });

  const stopJob = (
    projectId: ProjectId,
    job: O8Job,
    reason: O8JobStopReason,
    detail: string | null,
    pullRequest: O8JobPullRequest | null,
  ) =>
    Effect.flatMap(nowIso, (endedAt) =>
      settleJob(projectId, job, {
        status: "stopped",
        doing: null,
        stopped: { reason, detail },
        pullRequest,
        endedAt,
      }),
    );

  const projectOf = Effect.fn("O8JobLine.projectOf")(function* (projectId: ProjectId) {
    const project = yield* projects.getById(projectId);
    if (Option.isNone(project)) return yield* refuse("That project is no longer here.");
    const resolved = resolveProjectSettings(
      yield* settings.getSettings,
      projectId,
      project.value,
    ).settings;
    return { cwd: project.value.workspaceRoot, settings: resolved };
  });

  const defaultModel = Effect.fn("O8JobLine.defaultModel")(function* (
    projectId: ProjectId,
    defaults: Effect.Success<ReturnType<typeof projectOf>>["settings"],
  ) {
    const models = { settings: defaults, providers: yield* providers.getProviders };
    return resolveNewThreadModelSelection({
      defaultSelection: replaceHiddenModel(models, projectId, defaults.defaultModelSelection),
      fallbackSelection: replaceHiddenModel(models, projectId, defaults.fallbackModelSelection),
      ...models,
      projectId,
      now: DateTime.toEpochMillis(yield* DateTime.now),
    }).selection;
  });

  /** The remote branch the next job starts from, fetched now and holding the last merge. */
  const freshBase = Effect.fn("O8JobLine.freshBase")(function* (cwd: string, line: O8JobLine) {
    const remote = yield* git
      .resolvePrimaryRemoteName(cwd)
      .pipe(
        Effect.mapError(() =>
          startFailed("This project has no remote, so a pull request cannot be opened.", true),
        ),
      );
    const named =
      line.base ??
      (yield* git.resolveDefaultBranchName(cwd, remote).pipe(Effect.mapError(asStartFailed)));
    if (named === null) {
      return yield* startFailed("The repository's main branch could not be found.");
    }
    const branch = named.startsWith(`${remote}/`) ? named.slice(remote.length + 1) : named;
    const fetched = yield* git
      .fetchWorktreeBaseCommit({ cwd, refName: `${remote}/${branch}` })
      .pipe(Effect.mapError(asStartFailed));
    // Launching anyway would quietly use the old local copy.
    if (fetched === null) {
      return yield* startFailed(`The newest ${branch} could not be fetched from ${remote}.`);
    }
    if (line.mergedSha !== null) {
      const { exitCode } = yield* git
        .execute({
          operation: "O8JobLine.freshBase",
          cwd,
          args: ["merge-base", "--is-ancestor", line.mergedSha, fetched.commitSha],
          allowNonZeroExit: true,
        })
        .pipe(Effect.mapError(asStartFailed));
      if (exitCode !== 0) {
        return yield* startFailed(`${branch} does not have the last job's merge yet.`);
      }
    }
    return { branch: GitRefName.make(branch), ref: GitRefName.make(`${remote}/${branch}`) };
  });

  /**
   * Starts a claimed job. Its chat's ids come from the job and attempt, so whatever cut an earlier
   * try short, the same chat is found or made again and never a second one.
   */
  const launchJob = Effect.fn("O8JobLine.launchJob")(function* (line: O8JobLine, job: O8Job) {
    const { projectId } = line;
    const id = jobIdsOf(job);
    const threadId = ThreadId.make(id);
    const isThere = threads.getThreadShell(threadId).pipe(Effect.map((shell) => shell !== null));
    if (yield* isThere.pipe(Effect.mapError(asStartFailed))) return { threadId, base: line.base };

    const project = yield* projectOf(projectId).pipe(Effect.mapError(asStartFailed));
    const modelSelection = job.model ?? (yield* defaultModel(projectId, project.settings));
    if (modelSelection === null) {
      return yield* startFailed("This project has no model to start with. Pick one.", true);
    }
    const base = yield* freshBase(project.cwd, line);
    // Fetching takes a while, and the owner may have paused or cleared the line meanwhile.
    const current = yield* lineOf(projectId);
    const still = current.jobs.find((candidate) => candidate.id === job.id);
    if (current.paused || still?.status !== "starting" || still.attempt !== job.attempt) {
      return null;
    }
    yield* launches
      .launch({
        commandId: CommandId.make(id),
        threadId,
        projectId,
        title: jobTitleOf(job.task),
        titleRenamed: true,
        modelSelection,
        runtimeMode: job.runtimeMode ?? project.settings.defaultRuntimeMode,
        interactionMode: "default",
        workspaceStrategy: { type: "worktree", baseRef: base.ref, startFromOrigin: true },
        initialMessage: {
          messageId: MessageId.make(id),
          text: jobPrompt(job.task, base.branch),
          attachments: [],
        },
        // A reviewer compares the work with what was asked, which it reads from these.
        createdBy: job.addedBy,
        creationSource: job.addedBy === "agent" ? "mcp" : "server",
      })
      .pipe(
        Effect.catch((cause) =>
          isThere.pipe(
            Effect.orElseSucceed(() => false),
            Effect.flatMap((there) => (there ? Effect.void : Effect.fail(asStartFailed(cause)))),
          ),
        ),
      );
    return { threadId, base: base.branch };
  });

  const startJob = Effect.fn("O8JobLine.startJob")(function* (line: O8JobLine, job: O8Job) {
    const started = yield* launchJob(line, job).pipe(Effect.result);
    if (started._tag === "Success") {
      if (started.success !== null) {
        yield* settleJob(
          line.projectId,
          job,
          {
            status: "running",
            doing: "working",
            stopped: null,
            threadId: started.success.threadId,
          },
          { base: started.success.base },
        );
      }
      return;
    }
    const { detail, final } = started.failure;
    const tries = job.tries + 1;
    if (final || tries >= MAX_TRIES) {
      yield* stopJob(line.projectId, job, "could-not-start", detail, null);
      return;
    }
    yield* Effect.logInfo("oper8 job could not start yet", { jobId: job.id, tries, detail });
    yield* settleJob(line.projectId, job, { tries });
  });

  const readPull = Effect.fn("O8JobLine.readPull")(function* (
    projectId: ProjectId,
    key: Pick<O8JobPullRequest, "host" | "repository" | "number">,
    own: (headBranch: string) => boolean,
  ) {
    const { host, repository, number } = key;
    const detail = yield* pullRequests.detail({
      projectId,
      host,
      repository,
      number,
      allowStale: false,
    });
    return {
      pullRequest: {
        host,
        repository,
        number,
        url: detail.url,
        title: detail.title,
        state: detail.state,
      },
      own: own(detail.headBranch),
      endedAt: detail.state === "open" ? null : (detail.mergedAt ?? detail.closedAt),
      baseBranch: detail.baseBranch,
      mergeCommitSha: detail.mergeCommitSha ?? null,
    } satisfies JobPull;
  });

  /** Every pull request the job could end with, read from its host. Links alone may be old. */
  const readPulls = Effect.fn("O8JobLine.readPulls")(function* (
    line: O8JobLine,
    job: Pick<O8Job, "id" | "pullRequest">,
    thread: OrchestrationV2ThreadShell | null,
  ) {
    const elsewhere = line.jobs.flatMap((other) =>
      other.id === job.id || other.pullRequest === null ? [] : [other.pullRequest],
    );
    const links = visibleThreadPullRequests(thread?.pullRequests ?? []).filter(
      (link) => !elsewhere.some((key) => threadPullRequestKeysEqual(key, link)),
    );
    const saved = job.pullRequest;
    const keys = [
      ...links,
      ...(saved === null || links.some((link) => threadPullRequestKeysEqual(link, saved))
        ? []
        : [{ ...saved, source: "created" as const }]),
    ];
    return yield* Effect.forEach(
      keys,
      (key) =>
        readPull(
          line.projectId,
          key,
          (headBranch) => key.source === "created" || headBranch === thread?.branch,
        ),
      { concurrency: 3 },
    );
  });

  /** Looks at the line's current job once. True when the line moved on and the next is due. */
  const step = Effect.fn("O8JobLine.step")(function* (projectId: ProjectId) {
    const line = yield* lineOf(projectId);
    const job = currentO8Job(line);
    if (job === undefined) return false;

    if (job.status === "waiting" && !job.existing) {
      const startedAt = yield* nowIso;
      // The claim is on disk before anything starts.
      yield* modifyLine(projectId, (now) =>
        Effect.succeed(
          now.paused || currentO8Job(now)?.id !== job.id
            ? now
            : updateJob(now, job.id, { status: "starting", doing: null, tries: 0, startedAt }),
        ),
      );
      const claimed = yield* lineOf(projectId);
      const mine = currentO8Job(claimed);
      if (mine?.id !== job.id || mine.status !== "starting") return false;
      yield* startJob(claimed, mine);
      return false;
    }
    if (job.status === "starting") {
      if (line.paused) {
        const thread = yield* threads.getThreadShell(ThreadId.make(jobIdsOf(job)));
        if (thread === null) {
          yield* settleJob(projectId, job, { status: "waiting", startedAt: null });
          return false;
        }
      }
      yield* startJob(line, job);
      return false;
    }
    if (job.threadId === null && job.pullRequest === null) return false;

    const thread = job.threadId === null ? null : yield* threads.getThreadShell(job.threadId);
    const pulls = yield* readPulls(line, job, thread).pipe(
      Effect.tapError((cause) =>
        Effect.logInfo("oper8 job's pull request could not be read", { jobId: job.id, cause }),
      ),
      Effect.orElseSucceed(() => null),
    );
    const verdict = judgeJob({
      job,
      thread,
      pulls,
      now: DateTime.toEpochMillis(yield* DateTime.now),
    });
    const pullRequest = verdict.pull?.pullRequest ?? job.pullRequest;
    if (verdict.type === "merged") {
      yield* settleJob(
        projectId,
        job,
        {
          status: "merged",
          doing: null,
          stopped: null,
          pullRequest,
          endedAt: verdict.pull.endedAt ?? (yield* nowIso),
        },
        {
          mergedSha: verdict.pull.mergeCommitSha,
          ...(job.existing || line.base === null
            ? { base: GitRefName.make(verdict.pull.baseBranch) }
            : {}),
        },
      );
      return true;
    }
    if (verdict.type === "stopped") {
      if (job.stopped?.reason === verdict.reason) return false;
      yield* stopJob(projectId, job, verdict.reason, verdict.detail, pullRequest);
      return false;
    }
    // A stopped job stays stopped until something is seen to happen in it again.
    if (job.status === "stopped" && verdict.doing === "unreadable") return false;
    if (
      job.status !== "running" ||
      job.doing !== verdict.doing ||
      job.pullRequest?.number !== pullRequest?.number ||
      job.pullRequest?.state !== pullRequest?.state ||
      job.pullRequest?.title !== pullRequest?.title
    ) {
      yield* settleJob(projectId, job, {
        status: "running",
        doing: verdict.doing,
        stopped: null,
        endedAt: null,
        pullRequest,
      });
    }
    return false;
  });

  // One worker for every line, so nothing is ever decided or started twice at once.
  const worker = yield* makeDrainableWorker((projectId: ProjectId) =>
    step(projectId).pipe(Effect.repeat({ while: (movedOn) => movedOn }), Effect.asVoid),
  );

  const look = (projectId: ProjectId) => worker.enqueue(projectId);

  const checkWhere = (matches: (job: O8Job) => boolean) =>
    store.get.pipe(
      Effect.flatMap(({ lines }) =>
        Effect.forEach(
          lines.filter((line) => {
            const job = currentO8Job(line);
            return job !== undefined && matches(job);
          }),
          (line) => look(line.projectId),
          { discard: true },
        ),
      ),
    );

  /** The existing work to wait for, or null when it has already merged or is in the line. */
  const existingWork = Effect.fn("O8JobLine.existingWork")(function* (
    line: O8JobLine,
    after: O8JobLineAfter,
  ) {
    const { projectId } = line;
    const unfinished = line.jobs.filter((job) => !isO8JobEnded(job));
    if ("pullRequest" in after) {
      const key = normalizeThreadPullRequestKey(after.pullRequest);
      if (
        unfinished.some(
          ({ pullRequest }) => pullRequest !== null && threadPullRequestKeysEqual(pullRequest, key),
        )
      ) {
        return null;
      }
      const { pullRequest } = yield* readPull(projectId, key, () => true);
      if (pullRequest.state === "merged") return null;
      if (pullRequest.state === "closed") {
        return yield* refuse(`Pull request #${key.number} was closed without merging.`);
      }
      return { title: pullRequest.title, threadId: null, pullRequest };
    }
    const { threadId } = after;
    if (unfinished.some((job) => job.threadId === threadId)) return null;
    const thread = yield* threads.getThreadShell(threadId);
    if (thread === null || thread.deletedAt !== null || thread.projectId !== projectId) {
      return yield* refuse("That chat is not in this project.");
    }
    const pulls = yield* readPulls(line, { id: "", pullRequest: null }, thread);
    const verdict = judgeJob({
      job: { threadId, startedAt: null },
      thread,
      pulls,
      now: DateTime.toEpochMillis(yield* DateTime.now),
    });
    if (verdict.type === "stopped") {
      return yield* refuse("That chat has no open pull request and is not working on anything.");
    }
    const title = thread.title.trim() || "This chat";
    return verdict.type === "merged"
      ? null
      : { title, threadId, pullRequest: verdict.pull?.pullRequest ?? null };
  });

  const add: JobLineService["Service"]["add"] = Effect.fn("O8JobLine.add")(function* (
    input,
    actor = OWNER,
  ) {
    const { projectId } = input;
    yield* projectOf(projectId);
    const found =
      input.after === undefined ? null : yield* existingWork(yield* lineOf(projectId), input.after);
    const now = yield* nowIso;
    const blank = {
      existing: false,
      model: null,
      addedBy: actor.type,
      runtimeMode: actor.type === "agent" ? actor.runtimeMode : null,
      status: "waiting",
      doing: null,
      stopped: null,
      attempt: 1,
      tries: 0,
      threadId: null,
      pullRequest: null,
      startedAt: null,
      endedAt: null,
    } satisfies Omit<O8Job, "id" | "task">;
    const added: Array<O8Job> = [];
    if (found !== null) {
      added.push({
        ...blank,
        id: yield* randomUuidV4,
        task: found.title,
        existing: true,
        threadId: found.threadId,
        pullRequest: found.pullRequest,
        startedAt: now,
      });
    }
    for (const job of input.jobs) {
      added.push({ ...blank, id: yield* randomUuidV4, task: job.task, model: job.model ?? null });
    }
    const line = yield* modifyLine(projectId, (current) => {
      const unfinished = current.jobs.filter((job) => !isO8JobEnded(job)).length;
      if (unfinished + added.length > MAX_WAITING) {
        return Effect.fail(refuse(`A line holds up to ${MAX_WAITING} jobs.`));
      }
      // A line that had run out begins anew, from the branch asked for now.
      const fresh = unfinished === 0;
      const base = input.base ?? (fresh ? null : current.base);
      return Effect.succeed({
        ...current,
        base,
        mergedSha: base === current.base ? current.mergedSha : null,
        jobs: [...current.jobs, ...added],
      });
    });
    yield* look(projectId);
    return line;
  }, Effect.mapError(asRefusal));

  const waitingJob = (line: O8JobLine, jobId: string) => {
    const job = line.jobs.find((candidate) => candidate.id === jobId);
    if (job === undefined) return Effect.fail(refuse("That job is no longer in the line."));
    return job.status === "waiting"
      ? Effect.succeed(job)
      : Effect.fail(refuse("That job has already started."));
  };

  const change: JobLineService["Service"]["change"] = Effect.fn("O8JobLine.change")(function* (
    input,
    actor = OWNER,
  ) {
    const { projectId, jobId, before } = input;
    const project = yield* projectOf(projectId);
    const registered = yield* providers.getProviders;
    const line = yield* modifyLine(projectId, (current) =>
      Effect.gen(function* () {
        const job = yield* waitingJob(current, jobId);
        if (before !== undefined && before !== null) yield* waitingJob(current, before);
        const edits = input.task !== undefined || input.model !== undefined;
        if (job.existing && edits) {
          return yield* refuse("The line only waits for that one. Change it in its own chat.");
        }
        const next: Partial<O8Job> = {
          ...(input.task === undefined ? {} : { task: input.task }),
          ...(input.model === undefined ? {} : { model: input.model }),
        };
        let changed = edits ? updateJob(current, jobId, next) : current;
        if (edits && actor.type === "agent") {
          const held = job.runtimeMode ?? project.settings.defaultRuntimeMode;
          const model = next.model === undefined ? job.model : next.model;
          changed = updateJob(changed, jobId, {
            // Its chat starts with the task as the first message, and it is no longer the owner's.
            ...(input.task === undefined ? {} : { addedBy: "agent" as const }),
            runtimeMode:
              runtimeModeRank(held) < runtimeModeRank(actor.runtimeMode) ? held : actor.runtimeMode,
            // The owner may have picked an agent's own mode that this caller could not.
            model:
              model?.options === undefined || actor.runtimeMode === "full-access"
                ? model
                : {
                    ...model,
                    options:
                      withoutAgentModePicks(
                        model.options,
                        providerOptionDescriptors(
                          registered.find(({ instanceId }) => instanceId === model.instanceId),
                        ),
                      ) ?? [],
                  },
          });
        }
        return before === undefined ? changed : moveJob(changed, jobId, before);
      }),
    );
    yield* look(projectId);
    return line;
  }, Effect.mapError(asRefusal));

  const remove: JobLineService["Service"]["remove"] = Effect.fn("O8JobLine.remove")(function* ({
    projectId,
    jobId,
  }) {
    const line = yield* modifyLine(projectId, (current) =>
      waitingJob(current, jobId).pipe(
        Effect.as({ ...current, jobs: current.jobs.filter((job) => job.id !== jobId) }),
      ),
    );
    yield* look(projectId);
    return line;
  });

  const steer: JobLineService["Service"]["steer"] = Effect.fn("O8JobLine.steer")(function* ({
    projectId,
    move,
  }) {
    const endedAt = yield* nowIso;
    const line = yield* modifyLine(projectId, (current) => {
      switch (move.type) {
        case "pause":
          return Effect.succeed({ ...current, paused: true });
        case "resume":
          return Effect.succeed({ ...current, paused: false });
        case "clear":
          return Effect.succeed(emptyLine(projectId));
        case "retry":
        case "skip": {
          const job = currentO8Job(current);
          if (job?.id !== move.jobId) {
            return Effect.fail(refuse("The line has already moved on from that job."));
          }
          if (move.type === "skip") {
            return job.status === "running" || job.status === "stopped"
              ? Effect.succeed(
                  updateJob(current, job.id, { status: "skipped", doing: null, endedAt }),
                )
              : Effect.fail(refuse("That job has not started. Remove it instead."));
          }
          if (job.status !== "stopped") return Effect.fail(refuse("That job has not stopped."));
          if (job.existing) {
            return Effect.fail(refuse("The line did not start that one. Go on in its own chat."));
          }
          return Effect.succeed({
            ...updateJob(current, job.id, {
              status: "waiting",
              stopped: null,
              attempt: job.attempt + 1,
              tries: 0,
              threadId: null,
              pullRequest: null,
              startedAt: null,
              endedAt: null,
            }),
            // The owner saw why it stopped, which may be that this merge was taken back out.
            mergedSha: null,
          });
        }
      }
    });
    yield* look(projectId);
    return line;
  });

  const start = Effect.gen(function* () {
    yield* forkParked(
      Stream.runForEach(engine.streamDomainEvents, (event) =>
        event.type === "run.updated" ||
        event.type === "thread.pull-request-synced" ||
        event.type === "thread.pull-request-link-updated" ||
        event.type === "thread.deleted"
          ? checkWhere((job) => job.threadId === event.threadId)
          : Effect.void,
      ).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("oper8 job line event stream failed", { cause }),
        ),
      ),
    );
    yield* forkParked(
      checkWhere((job) => job.status !== "stopped").pipe(
        Effect.repeat(Schedule.spaced(CHECK_EVERY)),
      ),
    );
    yield* forkParked(
      checkWhere((job) => job.status === "stopped").pipe(
        Effect.repeat(Schedule.spaced(STOPPED_CHECK_EVERY)),
      ),
    );
  });

  return {
    service: JobLineService.of({
      subscribe: store.changes,
      lineOf,
      add,
      change,
      remove,
      steer,
      check: checkWhere(() => true).pipe(Effect.andThen(worker.drain)),
    }),
    start,
  };
});

export const layer = Layer.effect(
  JobLineService,
  make.pipe(
    Effect.tap(({ start }) => start),
    Effect.map(({ service }) => service),
  ),
);
