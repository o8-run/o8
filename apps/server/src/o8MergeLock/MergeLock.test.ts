/* oxlint-disable oper8/no-mock-soup-in-tests -- the one project the lock looks up is the only fake */
// oxlint-disable-next-line effecttsgo/node-builtin-import -- makes a real repository for the lock to read
import * as NodeChildProcess from "node:child_process";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { ProjectId, ThreadId } from "@oper8/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../config.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as MergeLock from "./MergeLock.ts";

const SHOP = ProjectId.make("shop");

const layer = Layer.mergeAll(
  Layer.mock(ProjectService.ProjectService)({
    listShells: () =>
      Effect.succeed([
        {
          id: SHOP,
          title: "Shop",
          repositoryIdentity: {
            canonicalKey: "github.com/acme/shop",
            locator: {
              source: "git-remote",
              remoteName: "origin",
              remoteUrl: "https://github.com/acme/shop.git",
            },
            provider: "github",
            owner: "acme",
            name: "shop",
          },
        } as never,
      ]),
  }),
  ServerConfig.layerTest(process.cwd(), { prefix: "o8-merge-lock-" }),
).pipe(Layer.provideMerge(NodeServices.layer));

const setup = Effect.gen(function* () {
  const lock = yield* MergeLock.make;
  const fs = yield* FileSystem.FileSystem;
  const { stateDir } = yield* ServerConfig.ServerConfig;
  yield* fs.makeDirectory(stateDir, { recursive: true });
  const write = (file: string, content: unknown) =>
    fs.writeFileString(
      `${stateDir}/${file}`,
      typeof content === "string" ? content : JSON.stringify(content),
    );
  return {
    settings: (mergeLock: boolean) =>
      write("o8-review-loop.json", {
        projects: [
          {
            projectId: SHOP,
            enabled: true,
            enabledAt: null,
            reviewerModel: null,
            maxRounds: 3,
            mergeLock,
          },
        ],
        loops: [],
      }),
    write,
    merge: (threadId: string, startedBy: string | null = threadId) =>
      lock.refuseMerge({
        threadId: ThreadId.make(threadId),
        startedBy: Effect.succeed(startedBy),
        projectId: SHOP,
        host: "github.com",
        repository: "acme/shop",
        number: 12,
      }),
    shell: (threadId: string, command: string, cwd = "/") =>
      lock.refuseCommand({
        threadId: ThreadId.make(threadId),
        startedBy: Effect.succeed(threadId),
        projectId: SHOP,
        command,
        cwd,
      }),
  };
});

it.effect("a chat that reads a stranger's words never merges, also where nothing is locked", () =>
  Effect.gen(function* () {
    const { merge, settings, shell } = yield* setup;
    yield* settings(false);
    expect(yield* merge("chat")).toBeNull();
    expect(yield* merge("o8review:12")).toContain("Not merged");
    expect(yield* merge("o8-customer-report:shop:r1:1")).toContain("Not merged");
    // Nor does a helper it starts, or one whose origin can't be read.
    expect(yield* merge("helper", "o8-customer-report:shop:r1:1")).toContain("Not merged");
    expect(yield* merge("helper", null)).toContain("Not merged");
    expect(yield* shell("o8review:12", "gh pr merge 12 -R acme/shop")).toContain("Not merged");
    expect(yield* shell("o8review:12", "gh pr view 12 && git diff main")).toBeNull();
  }).pipe(Effect.provide(layer)),
);

it.effect("settings that can't be read lock every project", () =>
  Effect.gen(function* () {
    const { merge, write } = yield* setup;
    expect(yield* merge("chat")).toBeNull();
    yield* write("o8-review-loop.json", "{broken");
    expect(yield* merge("chat")).toContain("Not merged");
  }).pipe(Effect.provide(layer)),
);

it.effect("one yes opens one merge", () =>
  Effect.gen(function* () {
    const { merge, settings, shell, write } = yield* setup;
    yield* settings(true);
    expect(yield* merge("chat")).toContain('titled "Merge #12"');
    yield* write("o8-asks.json", {
      asks: [
        {
          id: "one-yes",
          projectId: SHOP,
          threadId: "chat",
          requestId: "request",
          action: {
            title: "Merge #12",
            does: "Merges it.",
            reach: "outside",
            seenBy: "The team",
            undo: { possible: false, how: "It stays in the history." },
            notChecked: null,
          },
          status: "allowed",
          askedAt: "1970-01-01T00:00:00.000Z",
          answeredAt: "1970-01-01T00:00:00.000Z",
          answeredIn: "card",
          reply: null,
          result: null,
          endedAt: null,
        },
      ],
    });
    expect(yield* merge("chat")).toBeNull();
    expect(yield* shell("chat", "gh pr merge 12 -R acme/shop")).toBeNull();
    yield* TestClock.adjust("11 minutes");
    expect(yield* merge("chat")).toContain("Not merged");
  }).pipe(Effect.provide(layer)),
);

it.effect("a push that hides its branch is held, and one from another branch is not", () =>
  Effect.gen(function* () {
    const { settings, shell } = yield* setup;
    const fs = yield* FileSystem.FileSystem;
    yield* settings(true);
    const repo = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
    const git = (...args: ReadonlyArray<string>) =>
      NodeChildProcess.execFileSync("git", ["-C", repo, ...args], { stdio: "pipe" });
    git("init", "-q", "-b", "main");
    git("-c", "user.name=a", "-c", "user.email=a@b.c", "commit", "-q", "--allow-empty", "-m", "a");
    git("branch", "fix");

    expect(yield* shell("chat", "cd $SOMEWHERE && git push", repo)).toContain("doesn't show which");
    expect(yield* shell("chat", "B=main; git push origin HEAD:$B", repo)).toContain(
      "doesn't show which",
    );
    expect(yield* shell("chat", "git checkout README.md && git push", repo)).toContain("to main");
    expect(yield* shell("chat", "git checkout fix && git push", repo)).toBeNull();
    git("checkout", "-q", "fix");
    expect(yield* shell("chat", "git checkout README.md && git push", repo)).toBeNull();
    expect(yield* shell("chat", "git push", repo)).toBeNull();
  }).pipe(Effect.scoped, Effect.provide(layer)),
);
