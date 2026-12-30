/**
 * oper8's merge lock: in a project that has it on, an agent neither merges nor pushes to the main
 * branch itself. The review loop merges what passed, and the person's yes on a card opens it once.
 *
 * It reads what the review loop and the asks saved, because both need the orchestrator, which
 * needs the provider sessions this is part of.
 */
import * as NodeOS from "node:os";

import type { ThreadId } from "@oper8/contracts/baseSchemas";
import { O8AskState } from "@oper8/contracts/o8Ask";
import { O8ReviewLoopState } from "@oper8/contracts/o8ReviewLoop";
import type { OrchestrationProjectShell } from "@oper8/contracts/orchestrationProject";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as ServerConfig from "../config.ts";
import { ASKS_FILE } from "../o8Ask/askRules.ts";
import { isReportFixChat } from "../o8CustomerReports/reportRules.ts";
import { loopIdOf, REVIEWER_THREAD_PREFIX } from "../o8ReviewLoop/reviewLoopRules.ts";
import { REVIEW_LOOP_FILE } from "../o8ReviewLoop/reviewLoopStore.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as RepositoryIdentityResolver from "../project/RepositoryIdentityResolver.ts";
import {
  ownPullRequestRepositories,
  pullRequestSyncKey,
} from "../pullRequest/pullRequestSyncKey.ts";
import {
  type GitStep,
  gitStepsOf,
  heldMerge,
  heldPush,
  unclearPush,
  yesFor,
} from "./mergeLockRules.ts";

const decodeReviewLoop = Schema.decodeUnknownEffect(Schema.fromJsonString(O8ReviewLoopState));
const decodeAsks = Schema.decodeUnknownEffect(Schema.fromJsonString(O8AskState));

const MAIN_NAMES = ["main", "master"];
const NO_LOOPS: O8ReviewLoopState = { projects: [], loops: [] };
const NO_ASKS: O8AskState = { asks: [] };

/** Whether a chat works from a stranger's words: it reads them itself, or one that does began it. */
const readsStrangers = (threadId: string) =>
  threadId.startsWith(REVIEWER_THREAD_PREFIX) || isReportFixChat(threadId);

/** When each yes first opened the lock. Shared, since the merge tool and the shell each make a lock. */
const usedYeses = new Map<string, number>();

const isLocked = ({ enabled, mergeLock }: O8ReviewLoopState["projects"][number]) =>
  enabled && mergeLock === true;

interface Repository {
  /** Null for a repository a command names without its host. */
  readonly host: string | null;
  readonly repository: string;
}

const isRepositoryOf = (project: OrchestrationProjectShell, { host, repository }: Repository) => {
  const own = ownPullRequestRepositories(project.repositoryIdentity);
  if (host === null) {
    return own.some(({ key }) => key.repository.toLowerCase() === repository.toLowerCase());
  }
  const wanted = pullRequestSyncKey(
    { projectId: project.id, host, repository, number: 1 },
    project.repositoryIdentity,
  );
  return (
    wanted !== null &&
    own.some(({ key }) => key.host === wanted.host && key.repository === wanted.repository)
  );
};

/** The chat that the caller's chat and all between them grew out of, or null when unreadable. */
type StartedBy = Effect.Effect<string | null>;

export const make = Effect.gen(function* () {
  const config = yield* Effect.serviceOption(ServerConfig.ServerConfig);
  const projects = yield* Effect.serviceOption(ProjectService.ProjectService);
  const identities = yield* Effect.serviceOption(
    RepositoryIdentityResolver.RepositoryIdentityResolver,
  );
  const spawner = yield* Effect.serviceOption(ChildProcessSpawner.ChildProcessSpawner);
  const fs = yield* FileSystem.FileSystem;

  /** What a file in the state folder says, `empty` when there is none, or null when unreadable. */
  const read = <A, E>(
    file: string,
    decode: (text: string) => Effect.Effect<A, E>,
    empty: A,
  ): Effect.Effect<A | null> => {
    if (Option.isNone(config)) return Effect.succeed(empty);
    const path = `${config.value.stateDir}/${file}`;
    return fs.exists(path).pipe(
      Effect.flatMap((there) =>
        there ? Effect.flatMap(fs.readFileString(path), decode) : Effect.succeed(empty),
      ),
      Effect.orElseSucceed(() => null),
    );
  };

  /**
   * The projects this chat finds locked, or none, which is what nearly every check ends on. All are
   * for a chat that works from a stranger's words, and while that or the settings can't be read.
   */
  const locked = Effect.fn("O8MergeLock.locked")(function* (
    threadId: string | undefined,
    startedBy: StartedBy,
  ) {
    const state = yield* read(REVIEW_LOOP_FILE, decodeReviewLoop, NO_LOOPS);
    const every =
      state === null ||
      (threadId !== undefined &&
        (readsStrangers(threadId) ||
          (yield* startedBy.pipe(Effect.map((id) => id === null || readsStrangers(id))))));
    const ids = (state ?? NO_LOOPS).projects.filter(isLocked).map(({ projectId }) => projectId);
    if ((!every && ids.length === 0) || Option.isNone(projects)) {
      return { state: state ?? NO_LOOPS, shells: [] };
    }
    const shells = yield* projects.value
      .listShells(every ? undefined : { projectIds: ids })
      .pipe(Effect.orElseSucceed(() => []));
    return { state: state ?? NO_LOOPS, shells };
  });

  const saidYes = Effect.fn("O8MergeLock.saidYes")(function* (
    threadId: string,
    project: OrchestrationProjectShell,
    to: Parameters<typeof yesFor>[2],
  ) {
    const { asks } = (yield* read(ASKS_FILE, decodeAsks, NO_ASKS)) ?? NO_ASKS;
    const now = yield* Clock.currentTimeMillis;
    const yes = yesFor(asks, { threadId, project, now, used: usedYeses }, to);
    if (yes !== null && !usedYeses.has(yes)) usedYeses.set(yes, now);
    return yes !== null;
  });

  /** Whether the lock is on in a project. What can't be read counts as locked. */
  const holds = (projectId: string) =>
    Effect.map(
      read(REVIEW_LOOP_FILE, decodeReviewLoop, NO_LOOPS),
      (state) =>
        state === null ||
        state.projects.some((one) => one.projectId === projectId && isLocked(one)),
    );

  const refuseMerge = Effect.fn("O8MergeLock.refuseMerge")(function* (input: {
    readonly threadId: ThreadId | undefined;
    readonly startedBy: StartedBy;
    readonly projectId: string | null;
    readonly host: string;
    readonly repository: string;
    readonly number: number;
  }) {
    const { state, shells } = yield* locked(input.threadId, input.startedBy);
    const project = shells.find((shell) => isRepositoryOf(shell, input));
    if (project === undefined) return null;
    if (
      input.threadId !== undefined &&
      (yield* saidYes(input.threadId, project, { merge: input.number }))
    ) {
      return null;
    }
    const id = loopIdOf(input).toLowerCase();
    return heldMerge({
      project: project.title,
      number: input.number,
      loop: state.loops.find((loop) => loop.id.toLowerCase() === id),
      away: project.id !== input.projectId,
    });
  });

  const gitSays = Effect.fn("O8MergeLock.gitSays")(function* (
    dir: string,
    args: ReadonlyArray<string>,
  ) {
    if (Option.isNone(spawner)) return null;
    return yield* Effect.flatMap(ProcessRunner.ProcessRunner, (runner) =>
      runner.run({ command: "git", args: ["-C", dir, ...args], timeout: "5 seconds" }),
    ).pipe(
      Effect.provide(ProcessRunner.layer),
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner.value),
      Effect.map(({ code, stdout }) => (Number(code) === 0 ? stdout.trim() || null : null)),
      Effect.orElseSucceed(() => null),
    );
  });

  /** The locked project a step reaches: the one that holds the repository it names or runs in. */
  const reaches = Effect.fn("O8MergeLock.reaches")(function* (
    step: GitStep,
    shells: ReadonlyArray<OrchestrationProjectShell>,
    ownProject: string | null,
  ) {
    const { repository } = step;
    if (repository !== null) {
      return shells.find((shell) => isRepositoryOf(shell, { host: null, repository }));
    }
    const identity = Option.isNone(identities)
      ? null
      : yield* identities.value.resolve(step.dir).pipe(Effect.orElseSucceed(() => null));
    return shells.find((shell) =>
      identity === null
        ? shell.id === ownProject
        : shell.repositoryIdentity?.canonicalKey === identity.canonicalKey,
    );
  });

  /** The branch a push reaches, or null when Git can't say. */
  const branchOf = Effect.fn("O8MergeLock.branchOf")(function* (
    step: Extract<GitStep, { kind: "push" }>,
  ) {
    const { dir, branch, unsure } = step;
    if (step.unclear === true) return null;
    const isBranch =
      branch !== null &&
      (unsure !== true ||
        MAIN_NAMES.includes(branch) ||
        (yield* gitSays(dir, ["branch", "--all", "--list", branch, `*/${branch}`])) !== null);
    return isBranch ? branch : yield* gitSays(dir, ["branch", "--show-current"]);
  });

  /** Why an agent's shell command does not run, or null. */
  const refuseCommand = Effect.fn("O8MergeLock.refuseCommand")(function* (input: {
    readonly threadId: ThreadId;
    readonly startedBy: StartedBy;
    readonly projectId: string | null;
    readonly command: string;
    readonly cwd: string;
  }) {
    const steps = gitStepsOf(input.command, input.cwd);
    if (steps.length === 0) return null;
    const { state, shells } = yield* locked(input.threadId, input.startedBy);
    if (shells.length === 0) return null;
    for (const written of steps) {
      const step = { ...written, dir: written.dir.replace(/^~(?=\/|$)/, NodeOS.homedir()) };
      const project = yield* reaches(step, shells, input.projectId);
      if (project === undefined) continue;
      const away = project.id !== input.projectId;
      if (step.kind === "merge") {
        const { number } = step;
        if (number !== null && (yield* saidYes(input.threadId, project, { merge: number }))) {
          continue;
        }
        const own = ownPullRequestRepositories(project.repositoryIdentity).map(({ key }) =>
          number === null ? "" : loopIdOf({ ...key, number }).toLowerCase(),
        );
        return heldMerge({
          project: project.title,
          number,
          loop: state.loops.find((loop) => own.includes(loop.id.toLowerCase())),
          away,
        });
      }
      const origin = yield* gitSays(step.dir, ["rev-parse", "--abbrev-ref", "origin/HEAD"]);
      const main = origin === null ? MAIN_NAMES : [origin.replace(/^origin\//, "")];
      const branch = step.kind === "push-all" ? main[0]! : yield* branchOf(step);
      if (branch === null) return unclearPush(project.title, main[0]!);
      if (!main.includes(branch)) continue;
      if (yield* saidYes(input.threadId, project, { push: branch })) continue;
      return heldPush(project.title, branch, away);
    }
    return null;
  });

  return { refuseMerge, refuseCommand, holds };
});
