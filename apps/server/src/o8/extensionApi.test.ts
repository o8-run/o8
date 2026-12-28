import { ProjectId, RunId, ThreadId } from "@oper8/contracts/baseSchemas";
import * as NodeSqliteClient from "@oper8/shared/nodeSqliteClient";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { Provider, Story, Thread } from "../../testkit/story/Story.ts";
import {
  registerO8TurnContextResolver,
  resolveO8TurnContext,
  runO8FeatureMigrations,
  type O8FeatureMigration,
} from "./extensionApi.ts";

describe("oper8 extensionApi", () => {
  it.effect("runs feature migrations idempotently in a separate table per owner", () => {
    const migrations: ReadonlyArray<O8FeatureMigration> = [
      {
        owner: "o8.test",
        id: 1,
        name: "create_items",
        run: Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* sql`CREATE TABLE o8_test_items (id TEXT PRIMARY KEY, label TEXT NOT NULL)`;
        }),
      },
      {
        owner: "o8.test",
        id: 2,
        name: "seed_item",
        run: Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* sql`INSERT INTO o8_test_items (id, label) VALUES ('one', 'first')`;
        }),
      },
    ];

    return Effect.gen(function* () {
      const first = yield* runO8FeatureMigrations(migrations);
      const second = yield* runO8FeatureMigrations(migrations);
      const sql = yield* SqlClient.SqlClient;
      const rows = yield* sql<{ readonly id: string; readonly label: string }>`
        SELECT id, label FROM o8_test_items
      `;
      assert.deepStrictEqual(first, ["o8.test/1_create_items", "o8.test/2_seed_item"]);
      assert.deepStrictEqual(second, []);
      assert.deepStrictEqual(rows, [{ id: "one", label: "first" }]);
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" })));
  });

  it.effect("composes registered turn context resolvers and ignores empty results", () =>
    Effect.gen(function* () {
      const unregisterA = registerO8TurnContextResolver("test-a", () =>
        Effect.succeed("Context A"),
      );
      const unregisterB = registerO8TurnContextResolver("test-b", () => Effect.succeed(""));
      const unregisterC = registerO8TurnContextResolver("test-c", () =>
        Effect.succeed("Context C"),
      );
      return yield* resolveO8TurnContext({
        threadId: ThreadId.make("thread-1"),
        projectId: ProjectId.make("project-1"),
        runId: RunId.make("run-1"),
        userText: "hello",
      }).pipe(
        Effect.tap((text) => Effect.sync(() => assert.strictEqual(text, "Context A\n\nContext C"))),
        Effect.ensuring(
          Effect.sync(() => {
            unregisterA();
            unregisterB();
            unregisterC();
          }),
        ),
      );
    }),
  );

  it.effect("adds feature context to every message, and leaves a native resume without one", () => {
    const thread = Thread.ref("o8-turn-context");
    const story = Story.make({
      name: "o8-turn-context",
      providers: { codex: { supportsResumeTurn: true } },
    });
    const unregister = registerO8TurnContextResolver("test", () => Effect.succeed("O8_CONTEXT"));
    return story(
      Story.when(Thread.create(thread)),
      Story.when(Thread.send(thread, "First message")),
      Story.turnStarts(thread, /O8_CONTEXT[\s\S]*First message$/),
      Story.emit(Provider.turnCompleted(thread)),
      Story.when(Thread.send(thread, "Second message")),
      Story.turnStarts(thread, /O8_CONTEXT[\s\S]*Second message$/),
      Story.emit(Provider.turnInterrupted(thread)),
      Story.when(Thread.continue(thread)),
      Story.call(Provider.resumeTurn, { threadId: thread }),
      Story.succeed(Provider.resumeTurn),
    ).pipe(Effect.ensuring(Effect.sync(unregister)));
  });
});
