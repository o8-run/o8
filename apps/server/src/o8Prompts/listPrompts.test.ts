import { assert, it } from "@effect/vitest";
import { ThreadId } from "@oper8/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import * as Sqlite from "../persistence/Sqlite.ts";
import { listPrompts } from "./listPrompts.ts";

it.effect("lists what the person wrote, without what the timeline hides", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const run = (id: string, status: string, ordinal: number) =>
      sql`INSERT INTO orchestration_v2_projection_runs ${sql.insert({
        run_id: id,
        thread_id: "chat",
        ordinal,
        provider: "claudeAgent",
        status,
        requested_at: "2026-01-05T10:00:00.000Z",
        payload_json: "{}",
      })}`;
    yield* run("kept", "completed", 1);
    yield* run("undone", "rolled_back", 2);
    const messages: ReadonlyArray<
      readonly [id: string, more?: object, runId?: string, status?: string]
    > = [
      ["first", { text: "## Fix the **login**\n\n- see [the page](https://a.example/x)" }],
      ["agent", { createdBy: "agent" }],
      ["task", { scheduledTaskId: "daily" }],
      ["guest", { context: { records: [], guest: { name: "Ann", text: "hi" } } }],
      ["async-answer:1"],
      ["compact", { text: "/compact" }],
      ["undone", {}, "undone"],
      ["waiting", { inputIntent: "queued_turn" }, "kept", "pending"],
      ["last", { text: "Ship it" }],
    ];
    for (const [ordinal, [id, more, runId = "kept", status = "completed"]] of messages.entries()) {
      yield* sql`INSERT INTO orchestration_v2_projection_turn_items ${sql.insert({
        turn_item_id: `item-${id}`,
        thread_id: "chat",
        run_id: runId,
        ordinal,
        type: "user_message",
        status,
        updated_at: "2026-01-05T10:00:00.000Z",
        payload_json: JSON.stringify({ messageId: id, createdBy: "user", text: id, ...more }),
      })}`;
    }

    const { prompts } = yield* listPrompts({ threadId: ThreadId.make("chat") });
    assert.deepEqual(
      prompts.map(({ messageId, line }) => [messageId, line]),
      [
        ["first", "Fix the login see the page"],
        ["last", "Ship it"],
      ],
    );
  }).pipe(Effect.provide(Layer.fresh(Sqlite.layerMemory))),
);
