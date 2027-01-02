import * as Cache from "effect/Cache";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SecureRandom from "effect/crypto/SecureRandom";

import type { ThreadId } from "@oper8/contracts/baseSchemas";
import type {
  PullRequestConflicts as PullRequestConflictsResult,
  PullRequestConflictsInput,
} from "@oper8/contracts/pullRequest";

import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import { sourceControlDefinitions } from "../sourceControl/sourceControlDefinitions.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import { ownPullRequestRepositories, pullRequestSyncKey } from "./pullRequestSyncKey.ts";

const FETCH_TIMEOUT_MS = 30_000;

interface MergeAttempt {
  readonly baseSha: string;
  readonly files: ReadonlyArray<{
    readonly path: string;
    /** How many places git marked; zero for a file one side deleted or that is not text. */
    readonly marked: number;
  }>;
}

/**
 * Hosts say that a pull request conflicts but not where. This merges the two commits in memory
 * (`git merge-tree`), which touches no branch, index or working file. Anything it cannot tell is
 * null, never a failure: the file names are a detail beside the host's own answer.
 */
export class PullRequestConflicts extends Context.Service<
  PullRequestConflicts,
  {
    readonly read: (input: PullRequestConflictsInput) => Effect.Effect<PullRequestConflictsResult>;
  }
>()("oper8/pullRequest/PullRequestConflicts") {}

const splitNul = (output: string) => output.split("\0").filter((part) => part.length > 0);

const make = Effect.gen(function* () {
  const git = yield* GitVcsDriver.GitVcsDriver;
  const projects = yield* ProjectService.ProjectService;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const random = yield* SecureRandom.SecureRandom;

  const run = (cwd: string, args: ReadonlyArray<string>, timeoutMs?: number) =>
    git.execute({
      operation: "PullRequestConflicts.git",
      cwd,
      args,
      allowNonZeroExit: true,
      ...(timeoutMs === undefined ? {} : { timeoutMs }),
    });

  const attemptMerge = Effect.fn("PullRequestConflicts.attemptMerge")(function* (
    input: Omit<PullRequestConflictsInput, "threadId">,
  ) {
    const project = Option.getOrNull(yield* projects.getShell(input.projectId));
    const key = project && pullRequestSyncKey(input, project.repositoryIdentity);
    const own = ownPullRequestRepositories(project?.repositoryIdentity).find(
      (candidate) =>
        candidate.key.host === key?.host && candidate.key.repository === key.repository,
    );
    if (project === null || own === undefined) return null;
    const cwd = project.workspaceRoot;
    const provider = project.repositoryIdentity?.provider;
    const headRef =
      provider === undefined
        ? undefined
        : sourceControlDefinitions.get(provider).changeRequestHeadRef?.(input.number);
    const branchRef = `refs/heads/${input.baseBranch}`;
    if ((yield* run(cwd, ["check-ref-format", branchRef])).exitCode !== 0) return null;

    // Private refs, so a concurrent fetch or the user's own tracking branches are never moved.
    const scratch = `refs/oper8/conflicts/${yield* random.uuidV4()}`;
    return yield* Effect.gen(function* () {
      const fetched = yield* run(
        cwd,
        [
          "fetch",
          "--quiet",
          "--no-tags",
          "--no-write-fetch-head",
          "--no-auto-maintenance",
          "--refmap=",
          "--",
          own.locator.remoteName,
          `+${branchRef}:${scratch}/base`,
          ...(headRef === undefined ? [] : [`+${headRef}:${scratch}/head`]),
        ],
        FETCH_TIMEOUT_MS,
      );
      if (fetched.exitCode !== 0) return null;
      const base = yield* git.resolveCommit({ cwd, revision: `${scratch}/base` });
      const head = yield* git.resolveCommit({ cwd, revision: input.headSha });
      const merged = yield* run(cwd, [
        "merge-tree",
        "--write-tree",
        "--name-only",
        "--no-messages",
        "-z",
        head.commitSha,
        base.commitSha,
      ]);
      // 0 merges cleanly and 1 conflicts; anything else is git failing to answer.
      if (merged.exitCode !== 0 && merged.exitCode !== 1) return null;
      const [tree, ...paths] = splitNul(merged.stdout);
      if (tree === undefined) return null;
      if (paths.length === 0) return { baseSha: base.commitSha, files: [] };
      const marks = yield* run(cwd, [
        "grep",
        "--no-color",
        "-c",
        "-z",
        "-E",
        `^<<<<<<< ${head.commitSha}`,
        tree,
        "--",
        ":(top)",
      ]);
      const marked = new Map(
        marks.stdout.split("\n").flatMap((line) => {
          const [name, count] = line.split("\0");
          return name && count ? [[name.slice(tree.length + 1), Number(count)] as const] : [];
        }),
      );
      return {
        baseSha: base.commitSha,
        files: paths.map((path) => ({ path, marked: marked.get(path) ?? 0 })),
      };
    }).pipe(
      Effect.ensuring(
        Effect.forEach(["base", "head"], (name) =>
          run(cwd, ["update-ref", "-d", `${scratch}/${name}`]),
        ).pipe(Effect.ignore({ log: true })),
      ),
    );
  });

  // Readers poll while an agent resolves; only its checkout changes that often, not the merge.
  const attempts = yield* Cache.makeWith(
    (input: Omit<PullRequestConflictsInput, "threadId">): Effect.Effect<MergeAttempt | null> =>
      attemptMerge(input).pipe(
        Effect.catch((error) =>
          Effect.logInfo("Could not read a pull request's conflicts", { error }).pipe(
            Effect.as(null),
          ),
        ),
      ),
    {
      capacity: 64,
      timeToLive: (exit) => (Exit.isSuccess(exit) ? Duration.minutes(1) : Duration.zero),
    },
  );

  const resolvedIn = Effect.fn("PullRequestConflicts.resolvedIn")(function* (
    threadId: ThreadId,
    projectId: PullRequestConflictsInput["projectId"],
    attempt: MergeAttempt,
  ) {
    const { thread } = yield* threads.getThreadRecords(threadId, []);
    const cwd = thread.worktreePath;
    if (cwd === null || thread.projectId !== projectId) return new Set<string>();
    const all = attempt.files.map((file) => file.path);
    const contains = yield* run(cwd, ["merge-base", "--is-ancestor", attempt.baseSha, "HEAD"]);
    if (contains.exitCode === 0) return new Set(all);
    const merging = yield* run(cwd, ["rev-parse", "--quiet", "--verify", "MERGE_HEAD"]);
    if (merging.exitCode !== 0) return new Set<string>();
    const pathspecs = all.map((path) => `:(top,literal)${path}`);
    const [marks, unmerged] = yield* Effect.all([
      run(cwd, ["grep", "--full-name", "-l", "-z", "-E", "^<<<<<<< ", "--", ...pathspecs]),
      run(cwd, ["diff", "--name-only", "--diff-filter=U", "-z", "--", ...pathspecs]),
    ]);
    const stillMarked = new Set(splitNul(marks.stdout));
    const stillUnmerged = new Set(splitNul(unmerged.stdout));
    return new Set(
      attempt.files
        .filter((file) =>
          file.marked > 0 ? !stillMarked.has(file.path) : !stillUnmerged.has(file.path),
        )
        .map((file) => file.path),
    );
  });

  const read: PullRequestConflicts["Service"]["read"] = Effect.fn("PullRequestConflicts.read")(
    function* ({ projectId, host, repository, number, headSha, baseBranch, threadId }) {
      const attempt = yield* Cache.get(attempts, {
        projectId,
        host,
        repository,
        number,
        headSha,
        baseBranch,
      });
      if (attempt === null) return { files: null };
      const resolved =
        threadId === undefined || attempt.files.length === 0
          ? new Set<string>()
          : yield* resolvedIn(threadId, projectId, attempt).pipe(
              Effect.orElseSucceed(() => new Set<string>()),
            );
      return {
        files: attempt.files.map(({ path, marked }) => ({
          path,
          count: Math.max(1, marked),
          resolved: resolved.has(path),
        })),
      };
    },
  );

  return PullRequestConflicts.of({ read });
});

export const layer = Layer.effect(PullRequestConflicts, make);
