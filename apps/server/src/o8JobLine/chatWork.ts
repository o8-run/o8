/**
 * What it takes to have a new chat do a piece of work and see how it ended: the project it is in,
 * the newest code to start from, and its pull requests as their host has them now.
 */
import { GitRefName, type ProjectId } from "@oper8/contracts/baseSchemas";
import type { O8JobPullRequest } from "@oper8/contracts/o8JobLine";
import type { OrchestrationV2ThreadShell } from "@oper8/contracts/orchestrationV2";
import { resolveProjectSettings } from "@oper8/shared/projectSettings";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { projectDefaultModel } from "../o8/defaultModel.ts";
import { describe } from "../o8ReviewLoop/reviewLoopRules.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as PullRequestService from "../pullRequest/PullRequestService.ts";
import * as ServerSettings from "../serverSettings.ts";
import {
  threadPullRequestKeysEqual,
  visibleThreadPullRequests,
} from "../sourceControl/threadPullRequests.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import type { JobPull } from "./jobLineRules.ts";

/** Why a chat could not start. A `final` reason stays true however often it is tried. */
class StartFailed extends Schema.TaggedError<StartFailed>()("O8JobStartFailed", {
  detail: Schema.String,
  final: Schema.Boolean,
}) {}

export const startFailed = (detail: string, final = false) => new StartFailed({ detail, final });
export const asStartFailed = (cause: unknown) => startFailed(describe(cause));

export const makeChatWork = Effect.gen(function* () {
  const projects = yield* ProjectService.ProjectService;
  const providers = yield* ProviderRegistry.ProviderRegistry;
  const settings = yield* ServerSettings.ServerSettingsService;
  const pullRequests = yield* PullRequestService.PullRequestService;
  const git = yield* GitVcsDriver.GitVcsDriver;

  const projectOf = Effect.fn("O8ChatWork.projectOf")(function* (projectId: ProjectId) {
    const project = yield* projects.getById(projectId);
    if (Option.isNone(project)) return yield* startFailed("That project is no longer here.", true);
    const resolved = resolveProjectSettings(
      yield* settings.getSettings,
      projectId,
      project.value,
    ).settings;
    return { cwd: project.value.workspaceRoot, settings: resolved };
  });

  const defaultModel = Effect.fn("O8ChatWork.defaultModel")(function* (
    projectId: ProjectId,
    defaults: Effect.Success<ReturnType<typeof projectOf>>["settings"],
  ) {
    return yield* projectDefaultModel({
      projectId,
      settings: defaults,
      providers: yield* providers.getProviders,
    });
  });

  /** The remote branch new work starts from, fetched now. */
  const freshBase = Effect.fn("O8ChatWork.freshBase")(function* (
    cwd: string,
    /** Null uses the repository's default branch. */
    base: string | null = null,
    /** A merge it has to contain. */
    mergedSha: string | null = null,
  ) {
    const remote = yield* git
      .resolvePrimaryRemoteName(cwd)
      .pipe(
        Effect.mapError(() =>
          startFailed("This project has no remote, so a pull request cannot be opened.", true),
        ),
      );
    const named =
      base ??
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
    if (mergedSha !== null) {
      const { exitCode } = yield* git
        .execute({
          operation: "O8ChatWork.freshBase",
          cwd,
          args: ["merge-base", "--is-ancestor", mergedSha, fetched.commitSha],
          allowNonZeroExit: true,
        })
        .pipe(Effect.mapError(asStartFailed));
      if (exitCode !== 0) {
        return yield* startFailed(`${branch} does not have the last job's merge yet.`);
      }
    }
    return { branch: GitRefName.make(branch), ref: GitRefName.make(`${remote}/${branch}`) };
  });

  const readPull = Effect.fn("O8ChatWork.readPull")(function* (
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

  /** Every pull request a chat's work could end with, read from its host. Links may be old. */
  const readPulls = Effect.fn("O8ChatWork.readPulls")(function* (
    projectId: ProjectId,
    saved: O8JobPullRequest | null,
    thread: OrchestrationV2ThreadShell | null,
    /** Other work's pull requests, which this chat may only mention. */
    elsewhere: ReadonlyArray<O8JobPullRequest> = [],
  ) {
    const links = visibleThreadPullRequests(thread?.pullRequests ?? []).filter(
      (link) => !elsewhere.some((key) => threadPullRequestKeysEqual(key, link)),
    );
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
          projectId,
          key,
          (headBranch) => key.source === "created" || headBranch === thread?.branch,
        ),
      { concurrency: 3 },
    );
  });

  return { projectOf, defaultModel, freshBase, readPull, readPulls };
});
