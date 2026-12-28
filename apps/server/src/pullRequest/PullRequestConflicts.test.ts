/* oxlint-disable oper8/no-mock-soup-in-tests -- git is real; only the two lookups that say where to run it are stubbed */
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";

import { ProjectId, ThreadId } from "@oper8/contracts/baseSchemas";
import * as ServerConfig from "../config.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as PullRequestConflicts from "./PullRequestConflicts.ts";

const projectId = ProjectId.make("project-conflicts");
const threadId = ThreadId.make("thread-conflicts");

const layerGit = GitVcsDriver.layer.pipe(
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "oper8-conflicts-test-" })),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

it.layer(layerGit)("PullRequestConflicts", (it) => {
  it.effect("names what conflicts, and what the thread has resolved, without moving a ref", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const driver = yield* GitVcsDriver.GitVcsDriver;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: "oper8-conflicts-" });
      const remote = `${root}/remote.git`;
      const checkout = `${root}/checkout`;
      const worktree = `${root}/worktree`;
      const git = (cwd: string, ...args: ReadonlyArray<string>) =>
        driver
          .execute({ operation: "test", cwd, args, allowNonZeroExit: true })
          .pipe(Effect.map((result) => result.stdout.trim()));
      const write = (cwd: string, files: Record<string, string>) =>
        Effect.forEach(Object.entries(files), ([name, text]) =>
          fs.writeFileString(`${cwd}/${name}`, text),
        );
      const commit = (cwd: string, files: Record<string, string>, message: string) =>
        write(cwd, files).pipe(
          Effect.andThen(git(cwd, "add", "-A")),
          Effect.andThen(git(cwd, "commit", "-m", message)),
        );
      const middle = "\nb\nc\nd\ne\nf\ng\nh\n";

      yield* git(root, "init", "--bare", "-b", "main", remote);
      yield* git(root, "init", "-b", "main", checkout);
      yield* git(checkout, "config", "user.name", "Test");
      yield* git(checkout, "config", "user.email", "test@example.com");
      yield* git(checkout, "remote", "add", "origin", remote);
      yield* commit(checkout, { "two ends.txt": `a${middle}i\n`, "one.txt": "a\n" }, "start");
      yield* git(checkout, "push", "origin", "main");
      yield* git(checkout, "worktree", "add", "-b", "feature", worktree);
      yield* commit(worktree, { "two ends.txt": `A${middle}I\n`, "one.txt": "ours\n" }, "feature");
      yield* git(worktree, "push", "origin", "feature:refs/pull/7/head");
      const headSha = yield* git(worktree, "rev-parse", "HEAD");
      yield* commit(checkout, { "two ends.txt": `1${middle}9\n`, "one.txt": "theirs\n" }, "main");
      yield* git(checkout, "push", "origin", "main");
      yield* git(checkout, "reset", "--hard", "HEAD~1");
      const refs = yield* git(checkout, "for-each-ref");

      const layer = PullRequestConflicts.layer.pipe(
        Layer.provide(
          Layer.mock(ProjectService.ProjectService)({
            getShell: () =>
              Effect.succeedSome({
                id: projectId,
                title: "app",
                workspaceRoot: checkout,
                repositoryIdentity: {
                  canonicalKey: "github.com/acme/app",
                  provider: "github",
                  owner: "acme",
                  name: "app",
                  locator: {
                    source: "git-remote" as const,
                    remoteName: "origin",
                    remoteUrl: "https://github.com/acme/app.git",
                  },
                },
              } as never),
          }),
        ),
        Layer.provide(
          Layer.mock(ThreadManagementService.ThreadManagementService)({
            getThreadRecords: () =>
              Effect.succeed({ thread: { projectId, worktreePath: worktree } } as never),
          }),
        ),
      );
      const read = yield* Effect.gen(function* () {
        const service = yield* PullRequestConflicts.PullRequestConflicts;
        return service.read({
          projectId,
          host: "github.com",
          repository: "acme/app",
          number: 7,
          headSha,
          baseBranch: "main",
          threadId,
        });
      }).pipe(Effect.provide(layer));

      const conflicts = (...resolved: ReadonlyArray<string>) => ({
        files: [
          { path: "one.txt", count: 1, resolved: resolved.includes("one.txt") },
          { path: "two ends.txt", count: 2, resolved: resolved.includes("two ends.txt") },
        ],
      });
      assert.deepStrictEqual(yield* read, conflicts());
      assert.strictEqual(yield* git(checkout, "for-each-ref"), refs);
      assert.strictEqual(yield* git(checkout, "status", "--porcelain"), "");

      yield* git(worktree, "fetch", "origin", "main");
      yield* git(worktree, "merge", "FETCH_HEAD");
      assert.deepStrictEqual(yield* read, conflicts());
      yield* write(worktree, { "one.txt": "both\n" });
      assert.deepStrictEqual(yield* read, conflicts("one.txt"));
      yield* commit(worktree, { "two ends.txt": "both\n" }, "merge main");
      assert.deepStrictEqual(yield* read, conflicts("one.txt", "two ends.txt"));
    }),
  );
});
