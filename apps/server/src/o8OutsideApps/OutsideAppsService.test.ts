import { AuthSessionId, EnvironmentId, ProjectId, ThreadId } from "@oper8/contracts/baseSchemas";
import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeSqliteClient from "@oper8/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerConfig from "../config.ts";
import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import { O8_OUTSIDE_APPS_MIGRATIONS } from "./migrations.ts";
import * as OutsideAppsGate from "./outsideAppsGate.ts";
import * as OutsideAppsService from "./OutsideAppsService.ts";

type Scope = McpInvocationContext.McpInvocationScope;

const open = ProjectId.make("open");
const here = EnvironmentId.make("here");
const app = { client: { sessionId: AuthSessionId.make("grok") }, thread: undefined };
const chat = (id: string) => ({ client: undefined, thread: { threadId: ThreadId.make(id) } });

const layerTest = Layer.mergeAll(
  NodeSqliteClient.layer({ filename: ":memory:" }),
  ServerConfig.ServerConfig.layerTest(process.cwd(), { prefix: "o8-outside-apps-test-" }).pipe(
    Layer.provideMerge(NodeServices.layer),
  ),
);

/** What the door answers `caller` for one tool call: true, "hidden", or the refusal. */
const ask = Effect.fnUntraced(function* (caller: object, tool: string, args: object = {}) {
  const service = yield* OutsideAppsService.OutsideAppsService;
  const sql = yield* SqlClient.SqlClient;
  const check = yield* OutsideAppsGate.make.pipe(
    Effect.provideService(ProjectionStore.ProjectionStoreV2, {
      getThreadShell: (threadId: ThreadId) =>
        sql`SELECT project_id AS "projectId" FROM orchestration_v2_projection_threads WHERE thread_id = ${threadId}`.pipe(
          Effect.flatMap(([row]) =>
            row === undefined ? Effect.fail("missing") : Effect.succeed(row),
          ),
        ),
    } as never),
  );
  const onlyProjects = yield* service.limitFor(caller as Scope);
  return yield* check({
    method: "tools/call",
    target: tool,
    payload: { name: tool, arguments: args },
  }).pipe(
    Effect.provideService(McpInvocationContext.McpInvocationContext, {
      ...caller,
      environmentId: here,
      onlyProjects,
    } as Scope),
    Effect.map((visible) => (visible ? true : "hidden")),
    Effect.catch((error) => Effect.succeed(error.message)),
  );
});

it.effect("keeps an outside app, and the chats it takes part in, to the chosen projects", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const fs = yield* FileSystem.FileSystem;
    const config = yield* ServerConfig.ServerConfig;
    yield* sql`CREATE TABLE orchestration_v2_projection_threads (thread_id TEXT, project_id TEXT, payload_json TEXT)`;
    yield* sql`INSERT INTO orchestration_v2_projection_threads VALUES
      ('app-chat', 'open', '{"lineage":{"rootThreadId":"app-chat","parentThreadId":null}}'),
      ('app-helper', 'open', '{"lineage":{"rootThreadId":"app-chat","parentThreadId":"app-chat"}}'),
      ('own-chat', 'open', '{"lineage":{"rootThreadId":"own-chat","parentThreadId":null}}'),
      ('family-chat', 'family', '{"lineage":{"rootThreadId":"family-chat","parentThreadId":null}}')`;
    for (const migration of O8_OUTSIDE_APPS_MIGRATIONS) yield* migration.run;

    yield* Effect.gen(function* () {
      const service = yield* OutsideAppsService.OutsideAppsService;
      yield* service.noteChat(app as never, ThreadId.make("app-chat"));
      yield* service.noteChat(chat("own-chat") as never, ThreadId.make("own-chat"));
      const read = { threadId: "family-chat" };
      assert.strictEqual(yield* ask(app, "oper8_thread_read", read), true, "no limit chosen yet");

      yield* service.update({ projects: [open] });
      for (const caller of [app, chat("app-chat"), chat("app-helper")]) {
        assert.strictEqual(yield* ask(caller, "oper8_thread_read", { threadId: "own-chat" }), true);
        for (const [tool, args] of [
          ["oper8_thread_read", read],
          ["oper8_thread_read", { threadId: "gone" }],
          ["oper8_thread_list", { allProjects: true }],
          ["oper8_thread_list", { projectId: "family" }],
          [
            "oper8_thread_send",
            { threadId: "app-chat", tasks: [{ projectIds: ["open", "family"] }] },
          ],
          ["oper8_thread_list", { projectId: "open", environmentId: "elsewhere" }],
        ] as const) {
          assert.notStrictEqual(
            yield* ask(caller, tool, args),
            true,
            `${tool} ${JSON.stringify(args)}`,
          );
        }
        assert.strictEqual(yield* ask(caller, "oper8_thread_search", { query: "venue" }), "hidden");
      }
      assert.notStrictEqual(yield* ask(app, "oper8_thread_launch", { scratch: true }), true);
      assert.strictEqual(yield* ask(app, "o8_status"), "hidden");

      for (const free of [
        chat("own-chat"),
        { client: { ...app.client, ownMachine: true }, thread: undefined },
        { client: { ...app.client, linked: true }, thread: undefined },
      ]) {
        assert.strictEqual(yield* ask(free, "oper8_thread_read", read), true);
        assert.strictEqual(yield* ask(free, "oper8_thread_search", { query: "venue" }), true);
      }
    }).pipe(Effect.provide(OutsideAppsService.layer), Effect.scoped);

    yield* fs.writeFileString(`${config.baseDir}/o8-outside-apps.json`, "{ broken");
    yield* Effect.gen(function* () {
      const listing = yield* ask(app, "oper8_thread_list", { projectId: "open" });
      assert.notStrictEqual(listing, true, "an unreadable choice must not open everything");
    }).pipe(Effect.provide(OutsideAppsService.layer), Effect.scoped);
  }).pipe(Effect.provide(layerTest)),
);
