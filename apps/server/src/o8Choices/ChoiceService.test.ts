/* oxlint-disable oper8/no-mock-soup-in-tests -- the rule under test is what is saved when a message can or cannot be sent; a real send needs a provider */
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { ProjectId, RunId, ThreadId } from "@oper8/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as ChoiceService from "./ChoiceService.ts";

const threadId = ThreadId.make("thread:one");
const runId = RunId.make("run:one");
const amounts = { title: "Card amounts", picked: "$10", others: ["$20"], why: null };
const buying = { title: "How to buy", picked: "Counter", others: ["Phone", "Email"], why: null };

const layerWorld = (world: { told: Array<string>; tellingFails: boolean }) =>
  ChoiceService.layer.pipe(
    Layer.provideMerge(
      Layer.mock(ThreadManagement.ThreadManagementService)({
        getThreadShell: () =>
          Effect.succeed({ projectId: ProjectId.make("project"), activeRunId: runId } as never),
        sendToThread: ({ text }) =>
          world.tellingFails
            ? Effect.fail({ message: "The chat is locked." } as never)
            : Effect.sync(() => {
                world.told.push(text);
                return {} as never;
              }),
      }),
    ),
    Layer.provideMerge(ServerConfig.layerTest("/work", { prefix: "o8-choices-test-" })),
    Layer.provideMerge(NodeServices.layer),
  );

it.effect("shows a choice as switched only once its agent was told", () => {
  const world = { told: [] as Array<string>, tellingFails: true };
  return Effect.gen(function* () {
    const service = yield* ChoiceService.ChoiceService;
    const holds = service.subscribe({ threadId }).pipe(
      Stream.runHead,
      Effect.map((view) =>
        Option.getOrThrow(view).sets.flatMap(({ choices }) => choices.map(({ now }) => now)),
      ),
    );
    yield* service.list({ threadId, choices: [amounts, buying] });
    const toPhone = { threadId, runId, switches: [{ title: "How to buy", to: "Phone" }] };

    expect(Exit.isFailure(yield* Effect.exit(service.switch(toPhone)))).toBe(true);
    expect(yield* holds).toEqual(["$10", "Counter"]);

    world.tellingFails = false;
    yield* service.switch(toPhone);
    expect(yield* holds).toEqual(["$10", "Phone"]);
    expect(world.told).toEqual(['How to buy: "Phone", not "Counter".']);

    const madeUp = { threadId, runId, switches: [{ title: "How to buy", to: "Barter" }] };
    expect(Exit.isFailure(yield* Effect.exit(service.switch(madeUp)))).toBe(true);
    expect(world.told).toHaveLength(1);
  }).pipe(Effect.provide(layerWorld(world)));
});
