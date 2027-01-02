import { UsageReadError, type ThreadCostsInput } from "@oper8/contracts/usage";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import * as ThreadCosts from "./threadCosts.ts";
import * as UsageService from "./UsageService.ts";

/** Reads every stored agent turn in the window and prices it per thread. */
export const readThreadCosts = Effect.fn("usage.readThreadCosts")(function* (
  input: ThreadCostsInput,
) {
  const usage = yield* UsageService.UsageService;
  const sql = yield* SqlClient.SqlClient;
  const price = yield* usage.turnPricer;
  const since = input.sinceTime ?? "";
  const rows = yield* sql<ThreadCosts.ThreadTurnRow>`
    SELECT turns.thread_id AS "threadId",
      threads.title AS "title",
      threads.project_id AS "projectId",
      json_extract(threads.payload_json, '$.lineage.parentThreadId') AS "parentThreadId",
      turns.completed_at AS "completedAt",
      json_extract(turns.payload_json, '$.turnTokenUsage') AS "usageJson",
      json_extract(turns.payload_json, '$.model') AS "model"
    FROM orchestration_v2_projection_provider_turns AS turns
    JOIN orchestration_v2_projection_threads AS threads ON threads.thread_id = turns.thread_id
    WHERE threads.deleted_at IS NULL
      AND json_extract(turns.payload_json, '$.turnTokenUsage') IS NOT NULL
      AND (${since} = '' OR turns.completed_at >= ${since})
  `.pipe(
    Effect.mapError(
      (cause) =>
        new UsageReadError({
          reason: "scanFailed",
          detail: "Thread costs could not be read.",
          cause,
        }),
    ),
  );
  return {
    readAt: DateTime.formatIso(yield* DateTime.now),
    ...ThreadCosts.summarizeThreadCosts(rows, price, input.limit),
  };
});
