import type { MessageId } from "@oper8/contracts/baseSchemas";
import {
  O8_PROMPTS_WS_METHODS,
  O8PromptsError,
  type O8PromptsInput,
} from "@oper8/contracts/o8Prompts";
import { promptLine } from "@oper8/shared/o8/prompt-line";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** Far more than a line needs, so a long opening link still reads as its label. */
const READ_CHARACTERS = 4_000;
const MOST = 2_000;

/** What a person wrote in the chat, oldest first, without what the timeline hides. */
export const listPrompts = Effect.fn("O8Prompts.list")(
  function* ({ threadId }: O8PromptsInput) {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ readonly messageId: MessageId; readonly text: string }>`
      SELECT json_extract(item.payload_json, '$.messageId') AS "messageId",
        substr(json_extract(item.payload_json, '$.text'), 1, ${READ_CHARACTERS}) AS "text"
      FROM orchestration_v2_projection_turn_items AS item
        INDEXED BY orchestration_v2_projection_turn_items_user_message_idx
      LEFT JOIN orchestration_v2_projection_runs AS runs ON runs.run_id = item.run_id
      WHERE item.thread_id = ${threadId} AND item.type = 'user_message'
        AND json_valid(item.payload_json)
        AND COALESCE(runs.status, '') <> 'rolled_back'
        AND COALESCE(json_extract(item.payload_json, '$.createdBy'), 'user') = 'user'
        AND json_extract(item.payload_json, '$.scheduledTaskId') IS NULL
        AND json_extract(item.payload_json, '$.context.guest') IS NULL
        AND NOT (item.status = 'pending'
          AND json_extract(item.payload_json, '$.inputIntent') = 'queued_turn')
        AND json_extract(item.payload_json, '$.messageId') NOT LIKE 'async-answer:%'
        AND lower(trim(json_extract(item.payload_json, '$.text'))) <> '/compact'
      ORDER BY item.ordinal DESC, item.turn_item_id DESC
      LIMIT ${MOST}
    `;
    const lines = new Map(
      rows.toReversed().map(({ messageId, text }) => [messageId, promptLine(text)] as const),
    );
    return { prompts: [...lines].map(([messageId, line]) => ({ messageId, line })) };
  },
  Effect.mapError((cause) => new O8PromptsError({ cause })),
);

/** The WebSocket method. */
export const o8PromptsRpcHandlers = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return {
    [O8_PROMPTS_WS_METHODS.list]: (input: O8PromptsInput) =>
      listPrompts(input).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
  };
});
