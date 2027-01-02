import { assert, describe, it } from "@effect/vitest";
import { ProjectId, ThreadId } from "@oper8/contracts/baseSchemas";
import type { O8ReviewFinding, O8ReviewLoop } from "@oper8/contracts/o8ReviewLoop";
import type { O8ScorecardReadInput } from "@oper8/contracts/o8Scorecard";
import { ProviderInstanceId } from "@oper8/contracts/providerInstance";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import * as Sqlite from "../persistence/Sqlite.ts";
import { readScorecard } from "./readScorecard.ts";

const at = (minute: number) => `2026-01-05T10:${String(minute).padStart(2, "0")}:00.000Z`;
const PROJECT = ProjectId.make("project-1");

const finding = (id: string, severity: O8ReviewFinding["severity"]): O8ReviewFinding => ({
  id,
  severity,
  title: "The total is wrong",
  detail: "",
});

const loop = (
  number: number,
  options: {
    readonly found?: ReadonlyArray<ReadonlyArray<O8ReviewFinding>>;
    readonly change?: Partial<O8ReviewLoop>;
  } = {},
): O8ReviewLoop => ({
  id: `github.com/acme/app#${number}`,
  projectId: PROJECT,
  authorThreadId: ThreadId.make("author"),
  reviewerThreadId: ThreadId.make(`o8review:github-com-acme-app-${number}`),
  reviewerModel: { instanceId: ProviderInstanceId.make("claudeAgent"), model: "priced" },
  host: "github.com",
  repository: "acme/app",
  number,
  url: `https://github.com/acme/app/pull/${number}`,
  title: `Change ${number}`,
  status: "merged",
  readyReason: "passed",
  headSha: null,
  rounds: (options.found ?? [[]]).map((findings, index) => ({
    round: index + 1,
    reviewedSha: "abc1234",
    verdict: findings.length === 0 ? "pass" : "changes",
    summary: "",
    findings,
    fixes: [],
    startedAt: at(number),
    reviewedAt: at(number),
    fixedAt: null,
  })),
  maxRounds: 3,
  extraRounds: 0,
  pending: null,
  error: null,
  mergedSha: null,
  createdAt: at(number),
  updatedAt: at(number + 6),
  ...options.change,
});

interface Turn {
  readonly thread: string;
  readonly minute: number;
  /** One output token costs a dollar here; null reports no usage. */
  readonly usd: number | null;
  readonly model?: string;
  readonly message?: string;
}

/** Stores the turns and the pull requests the author's chat opened, then reads the scorecard. */
const read = (
  loops: ReadonlyArray<O8ReviewLoop>,
  turns: ReadonlyArray<Turn>,
  opened: ReadonlyArray<readonly [number: number, minute: number, source?: string]>,
  input: O8ScorecardReadInput = {},
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const pullRequests = opened.map(([number, minute, source = "created"]) => ({
      host: "github.com",
      repository: "acme/app",
      number,
      source,
      linkedAt: at(minute),
    }));
    yield* sql`INSERT INTO orchestration_v2_projection_threads ${sql.insert({
      thread_id: "author",
      project_id: PROJECT,
      title: "Author",
      default_provider: "claudeAgent",
      runtime_mode: "auto",
      interaction_mode: "default",
      created_at: at(0),
      updated_at: at(0),
      payload_json: JSON.stringify({ pullRequests }),
    })}`;
    for (const [index, turn] of turns.entries()) {
      const usage = {
        inputTokens: 0,
        outputTokens: turn.usd,
        models: [turn.model ?? "priced"],
        usageStatus: "complete",
      };
      const payload = JSON.stringify(turn.usd === null ? {} : { turnTokenUsage: usage });
      yield* sql`INSERT INTO orchestration_v2_projection_provider_turns ${sql.insert({
        provider_turn_id: `turn-${index}`,
        thread_id: turn.thread,
        provider_thread_id: turn.thread,
        node_id: `node-${index}`,
        run_attempt_id: `attempt-${index}`,
        ordinal: index,
        status: "completed",
        started_at: at(turn.minute),
        completed_at: at(turn.minute + 1),
        payload_json: payload,
      })}`;
      yield* sql`INSERT INTO orchestration_v2_projection_run_attempts ${sql.insert({
        attempt_id: `attempt-${index}`,
        thread_id: turn.thread,
        run_id: `run-${index}`,
        attempt_ordinal: 1,
        root_node_id: `node-${index}`,
        provider: "claudeAgent",
        provider_thread_id: turn.thread,
        status: "completed",
        payload_json: "{}",
      })}`;
      yield* sql`INSERT INTO orchestration_v2_projection_runs ${sql.insert({
        run_id: `run-${index}`,
        thread_id: turn.thread,
        ordinal: index,
        provider: "claudeAgent",
        status: "completed",
        requested_at: at(turn.minute),
        payload_json: JSON.stringify({ userMessageId: turn.message ?? `message-${index}` }),
      })}`;
    }
    return yield* readScorecard(
      loops,
      (model, totals) => (model === "priced" ? totals.outputTokens : null),
      input,
    );
  }).pipe(Effect.provide(Layer.fresh(Sqlite.layerMemory)));

const byNumber = <Change extends { readonly number: number }>(changes: ReadonlyArray<Change>) =>
  Object.fromEntries(changes.map((change) => [change.number, change]));

describe("readScorecard", () => {
  it.effect("counts pull requests, not findings that still stand in a later round", () =>
    Effect.gen(function* () {
      const card = yield* read(
        [
          loop(1, { found: [[finding("a", "major")], [finding("b", "major")], []] }),
          loop(2, { found: [[finding("a", "blocker"), finding("b", "major")]] }),
          loop(3, { found: [[finding("a", "minor")]], change: { mergesItself: true } }),
          // The merge cut this review short, so it has a round without a verdict.
          loop(4, {
            change: { readyReason: null, rounds: [{ ...loop(4).rounds[0]!, verdict: null }] },
          }),
          loop(5, { change: { status: "awaiting-approval" } }),
        ],
        [],
        [],
      );
      const numbers = (flag: "serious" | "mustFix" | "merged" | "mergedItself" | "mergedEarly") =>
        card.changes.filter((change) => change[flag]).map((change) => change.number);
      assert.deepStrictEqual(numbers("serious"), [2, 1]);
      assert.deepStrictEqual(numbers("mustFix"), [2]);
      assert.deepStrictEqual(numbers("merged"), [4, 3, 2, 1]);
      assert.deepStrictEqual(numbers("mergedItself"), [3]);
      assert.deepStrictEqual(numbers("mergedEarly"), [4]);
      assert.strictEqual(card.usualMinutesToMerge, 6);
    }),
  );

  it.effect("splits a chat's turns between its pull requests and counts each once", () =>
    Effect.gen(function* () {
      const card = yield* read(
        [loop(20), loop(21), loop(30)],
        [
          { thread: "author", minute: 1, usd: 100 },
          { thread: "author", minute: 10, usd: 6 },
          { thread: "author", minute: 19, usd: 4 },
          // Fixes #20 after the chat went on, and its reviewer looks twice.
          {
            thread: "author",
            minute: 24,
            usd: 3,
            message: "o8review:github-com-acme-app-20:r1:fix:0",
          },
          { thread: "author", minute: 28, usd: 8 },
          { thread: "author", minute: 40, usd: 500 },
          { thread: "o8review:github-com-acme-app-20", minute: 21, usd: 1 },
          { thread: "o8review:github-com-acme-app-20", minute: 26, usd: 1 },
        ],
        // #2 was opened before the loop was on, #9 is another chat's, and one turn opened two.
        [
          [2, 1],
          [9, 11, "agent"],
          [20, 20],
          [21, 20],
          [30, 29],
        ],
      );
      const changes = byNumber(card.changes);
      assert.deepStrictEqual(changes[20]?.author, { usd: 8, atLeast: false });
      assert.deepStrictEqual(changes[21]?.author, { usd: 5, atLeast: false });
      assert.deepStrictEqual(changes[30]?.author, { usd: 8, atLeast: false });
      assert.deepStrictEqual(changes[20]?.reviewer, { usd: 2, atLeast: false });
      // Reading only the later one splits the chat the same way.
      const later = yield* read(
        [loop(20), loop(30)],
        [
          { thread: "author", minute: 19, usd: 4 },
          { thread: "author", minute: 28, usd: 8 },
        ],
        [
          [20, 20],
          [30, 29],
        ],
        { since: at(25) },
      );
      assert.deepStrictEqual(
        later.changes.map(({ number, author }) => [number, author.usd]),
        [[30, 8]],
      );
    }),
  );

  it.effect("says a cost is not known, and leaves it out of the usual cost", () =>
    Effect.gen(function* () {
      const card = yield* read(
        [loop(10), loop(20), loop(30)],
        [
          { thread: "author", minute: 9, usd: 5 },
          { thread: "author", minute: 18, usd: 7 },
          { thread: "author", minute: 19, usd: null },
          { thread: "author", minute: 29, usd: 9, model: "no-price" },
          { thread: "o8review:github-com-acme-app-10", minute: 11, usd: 1 },
          { thread: "o8review:github-com-acme-app-20", minute: 21, usd: 1 },
        ],
        [
          [10, 10],
          [20, 20],
          [30, 30],
        ],
      );
      const changes = byNumber(card.changes);
      assert.deepStrictEqual(changes[20]?.author, { usd: 7, atLeast: true });
      assert.deepStrictEqual(changes[30]?.author, { usd: null, atLeast: false });
      assert.deepStrictEqual(changes[30]?.reviewer, { usd: null, atLeast: false });
      assert.strictEqual(card.costed, 1);
      assert.strictEqual(card.usualUsd, 6);
    }),
  );
});
