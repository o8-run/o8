/* oxlint-disable oper8/no-mock-soup-in-tests -- the hand-over is decided from chat states and one launch; a real launch needs a provider */
import * as NodeServices from "@effect/platform-node/NodeServices";
import { ProjectId, RunId, ThreadId } from "@oper8/contracts/baseSchemas";
import type { O8BriefPage } from "@oper8/contracts/o8Brief";
import { ProviderInstanceId } from "@oper8/contracts/providerInstance";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ServerConfig from "../config.ts";
import { resolveO8TurnContext } from "../o8/extensionApi.ts";
import * as ThreadLaunch from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as BriefService from "./BriefService.ts";

const threadId = ThreadId.make("thread:old");
const projectId = ProjectId.make("project:one");
const RULE = "Nothing collected from users, ever.";

const page: O8BriefPage = {
  goal: "Open the app to the public",
  now: ["The repository is public."],
  rules: [RULE, "Say little about the fork."],
  left: [{ text: "Write the release note", state: "now" }],
  proof: ["212 of 212 tests pass"],
};

const makeWorld = () => ({
  activeRunId: null as RunId | null,
  launchFails: false,
  launched: [] as Array<{
    threadId: ThreadId;
    workspaceStrategy: object;
    text: string;
    linkOrigin: unknown;
  }>,
  linkOrigin: { sessionId: "session:laptop", label: "Laptop", access: "approval-required" },
  settled: [] as Array<string>,
});
type World = ReturnType<typeof makeWorld>;

const layerWorld = (world: World) =>
  BriefService.layer.pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        Layer.mock(ThreadManagement.ThreadManagementService)({
          getThreadShell: (id) =>
            Effect.succeed({
              id,
              projectId,
              title: "Launch",
              modelSelection: { instanceId: ProviderInstanceId.make("claude"), model: "haiku" },
              runtimeMode: "full-access",
              interactionMode: "default",
              branch: "launch",
              worktreePath: "/work/launch",
              lineage: { relationshipToParent: null },
              activeRunId: world.activeRunId,
              linkOrigin: world.linkOrigin,
              pendingBackgroundTasks: [],
            } as never),
          closeThread: (input) =>
            Effect.sync(() => {
              world.settled.push(`${input.action}:${input.threadId}`);
              return { sequence: 1 };
            }),
        }),
        Layer.mock(ThreadLaunch.ThreadLaunchService)({
          launch: (input) =>
            world.launchFails
              ? Effect.fail({ message: "The folder is gone." } as never)
              : Effect.sync(() => {
                  world.launched.push({
                    threadId: input.threadId!,
                    workspaceStrategy: input.workspaceStrategy,
                    text: input.initialMessage!.text,
                    linkOrigin: input.linkOrigin,
                  });
                  return {} as never;
                }),
        }),
        ServerConfig.layerTest(process.cwd(), { prefix: "o8-brief-test-" }),
      ).pipe(Layer.provideMerge(NodeServices.layer)),
    ),
  );

const told = (chat: ThreadId, run: string) =>
  resolveO8TurnContext({ threadId: chat, projectId, runId: RunId.make(run), userText: "go" });

it.effect("a fresh chat gets the page once, without what the person struck", () => {
  const world = makeWorld();
  return Effect.gen(function* () {
    const service = yield* BriefService.BriefService;
    yield* service.write({ threadId, page });
    expect(yield* told(threadId, "run:1")).toBe("");

    yield* service.strike({ threadId, rule: RULE, struck: true });
    const { threadId: fresh } = yield* service.carryOn({ threadId, byOwnAgent: false });

    expect(world.launched).toMatchObject([
      {
        threadId: fresh,
        workspaceStrategy: { type: "existing_worktree", worktreePath: "/work/launch" },
        linkOrigin: world.linkOrigin,
      },
    ]);
    expect(world.settled).toEqual([`settle:${threadId}`]);
    expect((yield* service.read(threadId)).brief?.carriedTo).toBe(fresh);

    const first = yield* told(fresh, "run:first");
    expect(first).toContain("Goal: Open the app to the public");
    expect(first).toContain("Say little about the fork.");
    expect(first).toContain(threadId);
    expect(first).not.toContain(RULE);
    // A retry of the same turn needs it again; the next turn has it in its history.
    expect(yield* told(fresh, "run:first")).toBe(first);
    expect(yield* told(fresh, "run:second")).toBe("");
  }).pipe(Effect.provide(layerWorld(world)));
});

it.effect("a struck rule stays struck when the agent writes it again, and the agent is told", () =>
  Effect.gen(function* () {
    const service = yield* BriefService.BriefService;
    yield* service.write({ threadId, page });
    yield* service.strike({ threadId, rule: RULE, struck: true });

    const next = yield* told(threadId, "run:1");
    expect(next).toContain(`any more:\n- ${RULE}`);
    expect(yield* told(threadId, "run:2")).toBe("");

    yield* service.write({
      threadId,
      page: { ...page, rules: ["nothing collected from users, ever"] },
    });
    const { brief } = yield* service.read(threadId);
    expect(brief?.rules).toMatchObject([{ text: RULE }]);
    expect(brief?.rules[0]?.struckAt).not.toBeNull();
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("a running chat is not carried on, and a failed start leaves nothing behind", () => {
  const world = makeWorld();
  return Effect.gen(function* () {
    const service = yield* BriefService.BriefService;
    yield* service.write({ threadId, page });

    world.activeRunId = RunId.make("run:busy");
    const busy = yield* Effect.flip(service.carryOn({ threadId, byOwnAgent: false }));
    expect(busy.message).toContain("still working");

    world.activeRunId = null;
    world.launchFails = true;
    yield* Effect.flip(service.carryOn({ threadId, byOwnAgent: false }));
    expect((yield* service.read(threadId)).brief?.carriedTo).toBeNull();
    expect(world.settled).toEqual([]);
  }).pipe(Effect.provide(layerWorld(world)));
});
