import type { O8ReviewLoop } from "@oper8/contracts/o8ReviewLoop";
import {
  O8_SCORECARD_WS_METHODS,
  O8ScorecardError,
  type O8ScorecardReadInput,
} from "@oper8/contracts/o8Scorecard";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import * as ReviewLoopService from "../o8ReviewLoop/ReviewLoopService.ts";
import { reviewerThreadIdOf } from "../o8ReviewLoop/reviewLoopRules.ts";
import type { PriceTurn } from "../usage/threadCosts.ts";
import * as UsageService from "../usage/UsageService.ts";
import { costOf, splitTurns, type TurnRow } from "./costSplit.ts";
import { changeOf, scorecardOf } from "./scorecard.ts";

const authorOf = (loop: O8ReviewLoop) => (loop.reviewOnly === true ? null : loop.authorThreadId);

/** The loop's reviewer thread, and those of reviewers that could not finish. */
const reviewersOf = (loop: O8ReviewLoop) => [
  ...new Set([
    ...(loop.reviewerThreadId === null ? [] : [loop.reviewerThreadId as string]),
    reviewerThreadIdOf(loop.id),
    ...(loop.failedReviewers ?? []).map(
      (_, index) => `${reviewerThreadIdOf(loop.id)}-f${index + 1}`,
    ),
  ]),
];

/** Works the scorecard out from the reviews and the stored turns of their chats. */
export const readScorecard = Effect.fn("O8Scorecard.read")(
  function* (every: ReadonlyArray<O8ReviewLoop>, price: PriceTurn, input: O8ScorecardReadInput) {
    const sql = yield* SqlClient.SqlClient;
    const { projectId, since } = input;
    const loops = every
      .filter((loop) => projectId === undefined || loop.projectId === projectId)
      .filter((loop) => since === undefined || Date.parse(loop.createdAt) >= Date.parse(since))
      .toSorted((left, right) => left.createdAt.localeCompare(right.createdAt));

    const authors = [...new Set(loops.flatMap((loop) => authorOf(loop) ?? []))];
    const threadIds = [...authors, ...loops.flatMap(reviewersOf)];
    const turns = yield* sql<TurnRow>`
      SELECT turns.thread_id AS "threadId",
        turns.started_at AS "startedAt",
        json_extract(runs.payload_json, '$.userMessageId') AS "messageId",
        json_extract(turns.payload_json, '$.turnTokenUsage') AS "usageJson",
        json_extract(turns.payload_json, '$.model') AS "model"
      FROM orchestration_v2_projection_provider_turns AS turns
      LEFT JOIN orchestration_v2_projection_run_attempts AS attempts
        ON attempts.attempt_id = turns.run_attempt_id
      LEFT JOIN orchestration_v2_projection_runs AS runs ON runs.run_id = attempts.run_id
      WHERE ${sql.in("turns.thread_id", threadIds)}
        AND turns.started_at IS NOT NULL AND turns.completed_at IS NOT NULL
      ORDER BY turns.started_at
    `;
    const links = yield* sql<{
      readonly threadId: string;
      readonly id: string;
      readonly openedAt: string;
    }>`
      SELECT threads.thread_id AS "threadId",
        json_extract(link.value, '$.host') || '/' || json_extract(link.value, '$.repository')
          || '#' || json_extract(link.value, '$.number') AS "id",
        json_extract(link.value, '$.linkedAt') AS "openedAt"
      FROM orchestration_v2_projection_threads AS threads,
        json_each(threads.payload_json, '$.pullRequests') AS link
      WHERE ${sql.in("threads.thread_id", authors)}
        AND json_extract(link.value, '$.source') = 'created'
    `;

    const turnsOf = Map.groupBy(turns, (turn) => turn.threadId);
    const linksOf = Map.groupBy(links, (link) => link.threadId);
    const loopsOf = Map.groupBy(every, (loop) => authorOf(loop) ?? "");
    const splits = new Map(
      authors.map((author) => {
        const opened = new Map((linksOf.get(author) ?? []).map((link) => [link.id, link]));
        const reviewed = loopsOf.get(author) ?? [];
        // A pull request that was unlinked since still had its turns.
        for (const { id, createdAt } of reviewed) {
          if (!opened.has(id)) opened.set(id, { threadId: author, id, openedAt: createdAt });
        }
        return [
          author as string,
          splitTurns(
            turnsOf.get(author) ?? [],
            [...opened.values()].toSorted((left, right) =>
              left.openedAt.localeCompare(right.openedAt),
            ),
            (messageId) =>
              reviewed.find(({ id }) => messageId.startsWith(`${reviewerThreadIdOf(id)}:`))?.id ??
              null,
          ),
        ];
      }),
    );

    const changes = loops.map((loop) => {
      const author = costOf(splits.get(authorOf(loop) ?? "")?.get(loop.id) ?? [], price);
      const reviewer = costOf(
        reviewersOf(loop)
          .flatMap((threadId) => turnsOf.get(threadId) ?? [])
          .map((turn) => ({ turn, share: 1 })),
        price,
      );
      return changeOf(loop, {
        author: author.cost,
        authorModel: author.model,
        reviewer: reviewer.cost,
      });
    });
    return scorecardOf(changes);
  },
  Effect.mapError((cause) => new O8ScorecardError({ cause })),
);

/** The scorecard's WebSocket method. */
export const o8ScorecardRpcHandlers = Effect.gen(function* () {
  const reviews = yield* ReviewLoopService.ReviewLoopService;
  const usage = yield* UsageService.UsageService;
  const sql = yield* SqlClient.SqlClient;
  return {
    [O8_SCORECARD_WS_METHODS.read]: Effect.fnUntraced(
      function* (input: O8ScorecardReadInput) {
        const state = yield* Stream.runHead(reviews.subscribe);
        const price = yield* usage.turnPricer;
        return yield* readScorecard(
          Option.match(state, { onNone: () => [], onSome: ({ loops }) => loops }),
          price,
          input,
        ).pipe(Effect.provideService(SqlClient.SqlClient, sql));
      },
      Effect.catchTags({ UsageReadError: (cause) => new O8ScorecardError({ cause }) }),
    ),
  };
});
