import { assert, it } from "@effect/vitest";
import { RunId, ThreadId } from "@oper8/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import * as Sqlite from "../persistence/Sqlite.ts";
import { readRunStory } from "./readRunStory.ts";

const at = "2026-01-05T10:00:00.000Z";

it.effect("adds up the run's files once compared, and reads its last test run", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const checkpoint = (id: string, run: string, status: string, files: ReadonlyArray<object>) =>
      sql`INSERT INTO orchestration_v2_projection_checkpoints ${sql.insert({
        checkpoint_id: id,
        thread_id: "chat",
        scope_id: `scope-${id}`,
        run_id: run,
        node_id: "node",
        ordinal_within_scope: 1,
        app_run_ordinal: 1,
        status,
        captured_at: at,
        payload_json: JSON.stringify({ files }),
      })}`;
    yield* checkpoint("folder", "run", "ready", [
      { path: "a.ts", additions: 40, deletions: 2 },
      { path: "b.ts", additions: 100, deletions: 30 },
    ]);
    yield* checkpoint("repository", "run", "ready", [{ path: "c.ts", additions: 2, deletions: 6 }]);
    yield* checkpoint("undone", "run", "stale", [{ path: "d.ts", additions: 9, deletions: 9 }]);
    yield* checkpoint("other", "quiet", "ready", []);
    const commands = [
      ["vp test run", " Tests  1 failed | 3 passed (4)"],
      ["vp test run", " Tests  4 passed (4)"],
      ["cat latest.log", "done"],
    ] as const;
    for (const [ordinal, [input, output]] of commands.entries()) {
      yield* sql`INSERT INTO orchestration_v2_projection_turn_items ${sql.insert({
        turn_item_id: `item-${ordinal}`,
        thread_id: "chat",
        run_id: "run",
        ordinal,
        type: "command_execution",
        status: "completed",
        updated_at: at,
        payload_json: JSON.stringify({ input, output }),
      })}`;
    }
    const story = (runId: string) =>
      readRunStory({ threadId: ThreadId.make("chat"), runId: RunId.make(runId) });
    assert.deepEqual(yield* story("run"), {
      changes: { files: 3, additions: 142, deletions: 38 },
      tests: { passed: 4, failed: 0 },
    });
    assert.deepEqual(yield* story("quiet"), { changes: null, tests: null });

    yield* sql`INSERT INTO orchestration_v2_effect_outbox ${sql.insert({
      effect_id: "effect:checkpoint.capture:late",
      command_id: "command",
      thread_id: "chat",
      effect_type: "checkpoint.capture",
      payload_json: "{}",
      status: "running",
      available_at: at,
      created_at: at,
      updated_at: at,
    })}`;
    const early = yield* story("late").pipe(Effect.forkChild);
    yield* TestClock.adjust("1 second");
    assert.deepEqual(yield* Fiber.join(early), { changes: null, tests: null });
    const patient = yield* story("late").pipe(Effect.forkChild);
    yield* TestClock.adjust("300 millis");
    yield* checkpoint("late", "late", "ready", [{ path: "a.ts", additions: 1, deletions: 0 }]);
    yield* sql`UPDATE orchestration_v2_effect_outbox SET status = 'succeeded'`;
    yield* TestClock.adjust("100 millis");
    assert.deepEqual((yield* Fiber.join(patient)).changes, {
      files: 1,
      additions: 1,
      deletions: 0,
    });
  }).pipe(Effect.provide(Layer.fresh(Sqlite.layerMemory))),
);
