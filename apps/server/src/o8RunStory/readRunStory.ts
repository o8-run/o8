import {
  O8_RUN_STORY_WS_METHODS,
  O8RunStoryError,
  type O8RunStoryInput,
} from "@oper8/contracts/o8RunStory";
import { readTestOutcome } from "@oper8/shared/o8/work-outcome";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as SqlClient from "effect/sql/SqlClient";

/** A notice should not wait on a slow folder: without the count it still says what happened. */
const MOST_WAIT = "1 second";
const OUTPUT_TAIL = 6_000;
const MOST_COMMANDS = 20;

export const readRunStory = Effect.fn("O8RunStory.read")(
  function* ({ threadId, runId }: O8RunStoryInput) {
    const sql = yield* SqlClient.SqlClient;
    // A run ends before its folder has been compared.
    yield* sql`
      SELECT effect_id FROM orchestration_v2_effect_outbox
      WHERE effect_id = ${`effect:checkpoint.capture:${runId}`} AND status IN ('pending', 'running')
    `.pipe(
      Effect.repeat({
        until: (comparing) => comparing.length === 0,
        schedule: Schedule.spaced("100 millis"),
      }),
      Effect.timeoutOption(MOST_WAIT),
    );
    const [changes] = yield* sql<{
      readonly files: number;
      readonly additions: number;
      readonly deletions: number;
    }>`
      SELECT COUNT(*) AS "files",
        COALESCE(SUM(json_extract(file.value, '$.additions')), 0) AS "additions",
        COALESCE(SUM(json_extract(file.value, '$.deletions')), 0) AS "deletions"
      FROM orchestration_v2_projection_checkpoints AS checkpoint,
        json_each(checkpoint.payload_json, '$.files') AS file
      WHERE checkpoint.run_id = ${runId} AND checkpoint.thread_id = ${threadId}
        AND checkpoint.status = 'ready' AND checkpoint.app_run_ordinal IS NOT NULL
    `;
    const commands = yield* sql<{ readonly input: string; readonly output: string }>`
      SELECT json_extract(payload_json, '$.input') AS "input",
        substr(json_extract(payload_json, '$.output'), ${-OUTPUT_TAIL}) AS "output"
      FROM orchestration_v2_projection_turn_items
      WHERE thread_id = ${threadId} AND run_id = ${runId} AND type = 'command_execution'
        AND json_extract(payload_json, '$.input') LIKE '%test%'
        AND json_extract(payload_json, '$.output') IS NOT NULL
      ORDER BY ordinal DESC
      LIMIT ${MOST_COMMANDS}
    `;
    let tests = null;
    for (const { input, output } of commands) {
      tests = readTestOutcome(input, output);
      if (tests !== null) break;
    }
    return { changes: changes === undefined || changes.files === 0 ? null : changes, tests };
  },
  Effect.mapError((cause) => new O8RunStoryError({ cause })),
);

/** The WebSocket method. */
export const o8RunStoryRpcHandlers = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return {
    [O8_RUN_STORY_WS_METHODS.read]: (input: O8RunStoryInput) =>
      readRunStory(input).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
  };
});
