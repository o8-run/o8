import { ProjectId, RunId, ThreadId } from "@oper8/contracts/baseSchemas";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeSqliteClient from "@oper8/shared/nodeSqliteClient";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerConfig from "../config.ts";
import { resolveO8TurnContext } from "../o8/extensionApi.ts";
import * as ReplyStyleService from "./ReplyStyleService.ts";

const turn = (threadId: string) =>
  resolveO8TurnContext({
    threadId: ThreadId.make(threadId),
    projectId: ProjectId.make("p"),
    runId: RunId.make("r"),
    userText: "hi",
  });

it.effect("adds the reply style to owner threads only, and the switch turns it off", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`CREATE TABLE orchestration_v2_projection_threads (thread_id TEXT, payload_json TEXT)`;
    yield* sql`INSERT INTO orchestration_v2_projection_threads VALUES
      ('owner', '{"lineage":{"parentThreadId":null,"relationshipToParent":null}}'),
      ('side', '{"lineage":{"parentThreadId":"owner","relationshipToParent":null,"sideChat":true}}'),
      ('sub', '{"lineage":{"parentThreadId":"owner","relationshipToParent":"subagent"}}'),
      ('delegated', '{"lineage":{"parentThreadId":null,"relationshipToParent":null},"delegatedFrom":{"environmentId":"x"}}')`;
    yield* Effect.scoped(
      Effect.gen(function* () {
        const service = yield* ReplyStyleService.ReplyStyleService;
        assert.include(yield* turn("owner"), "<o8_reply_style>");
        assert.include(yield* turn("side"), "<o8_reply_style>");
        assert.include(yield* turn("unknown"), "<o8_reply_style>");
        assert.strictEqual(yield* turn("sub"), "");
        assert.strictEqual(yield* turn("delegated"), "");
        yield* service.update({ enabled: false });
        assert.strictEqual(yield* turn("owner"), "");
        yield* service.update({ enabled: true });
        assert.include(yield* turn("owner"), "<o8_reply_style>");
      }).pipe(Effect.provide(ReplyStyleService.layer)),
    );
    assert.strictEqual(yield* turn("owner"), "");
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        NodeSqliteClient.layer({ filename: ":memory:" }),
        ServerConfig.ServerConfig.layerTest(process.cwd(), { prefix: "o8-reply-style-test-" }).pipe(
          Layer.provideMerge(NodeServices.layer),
        ),
      ),
    ),
  ),
);
