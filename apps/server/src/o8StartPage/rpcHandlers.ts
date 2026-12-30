import {
  O8_START_PAGE_WS_METHODS,
  O8StartPageError,
  type O8ResultInput,
} from "@oper8/contracts/o8StartPage";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import type { BriefService } from "../o8Brief/BriefService.ts";
import { firstWords } from "./firstWords.ts";

/** Enough to hold the first line that has words. */
const READ = 2_000;

/** What the start page asks for. Older clients never call it. */
export const o8StartPageRpcHandlers = (briefs: BriefService["Service"]) =>
  Effect.map(SqlClient.SqlClient, (sql) => ({
    [O8_START_PAGE_WS_METHODS.nextSteps]: (_input: object) => briefs.nextSteps,
    [O8_START_PAGE_WS_METHODS.result]: Effect.fn("O8StartPage.result")(
      function* ({ threadId, runId }: O8ResultInput) {
        const [reply] = yield* sql<{ readonly text: string | null }>`
          SELECT substr(json_extract(payload_json, '$.text'), 1, ${READ}) AS "text"
          FROM orchestration_v2_projection_messages
          WHERE run_id = ${runId} AND thread_id = ${threadId} AND role = 'assistant'
          ORDER BY created_at DESC, message_id DESC
          LIMIT 1
        `;
        return { text: firstWords(reply?.text ?? "") };
      },
      Effect.mapError((cause) => new O8StartPageError({ cause })),
    ),
  }));
