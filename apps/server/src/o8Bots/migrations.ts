import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import type { O8FeatureMigration } from "../o8/extensionApi.ts";

export const O8_BOTS_MIGRATIONS: ReadonlyArray<O8FeatureMigration> = [
  {
    owner: "o8.bots",
    id: 1,
    name: "create_bot_tables",
    run: Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`
        CREATE TABLE IF NOT EXISTS o8_bots (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          handle TEXT NOT NULL,
          instructions TEXT NOT NULL DEFAULT '',
          project_id TEXT NOT NULL,
          thread_id TEXT NOT NULL UNIQUE,
          model_selection_json TEXT,
          runtime_mode TEXT NOT NULL,
          memory_mode TEXT NOT NULL DEFAULT 'managed_by_o8',
          avatar_color TEXT NOT NULL DEFAULT '#2a3ff0',
          avatar_glyph TEXT NOT NULL DEFAULT 'B',
          archived_at TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )
      `;
      yield* sql`
        CREATE UNIQUE INDEX IF NOT EXISTS idx_o8_bots_handle_active
        ON o8_bots(handle)
        WHERE archived_at IS NULL
      `;
      yield* sql`
        CREATE TABLE IF NOT EXISTS o8_bot_memories (
          bot_id TEXT NOT NULL,
          id TEXT NOT NULL,
          owner TEXT NOT NULL,
          text TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          PRIMARY KEY (bot_id, id)
        )
      `;
      yield* sql`
        CREATE INDEX IF NOT EXISTS idx_o8_bot_memories_bot_updated
        ON o8_bot_memories(bot_id, updated_at DESC)
      `;
      yield* sql`
        CREATE TABLE IF NOT EXISTS o8_bot_runs (
          id TEXT PRIMARY KEY,
          bot_id TEXT NOT NULL,
          run_thread_id TEXT NOT NULL,
          title TEXT NOT NULL,
          status TEXT NOT NULL,
          summary TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )
      `;
      yield* sql`
        CREATE INDEX IF NOT EXISTS idx_o8_bot_runs_bot_created
        ON o8_bot_runs(bot_id, created_at DESC)
      `;
    }),
  },
  {
    owner: "o8.bots",
    id: 2,
    name: "bot_page",
    run: Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`ALTER TABLE o8_bots ADD COLUMN about TEXT NOT NULL DEFAULT ''`;
      yield* sql`ALTER TABLE o8_bot_runs ADD COLUMN run_id TEXT`;
      yield* sql`ALTER TABLE o8_bot_runs ADD COLUMN started_by TEXT NOT NULL DEFAULT 'bot'`;
      yield* sql`ALTER TABLE o8_bot_runs ADD COLUMN started_from TEXT`;
    }),
  },
  {
    owner: "o8.bots",
    id: 3,
    name: "bot_face",
    run: Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`ALTER TABLE o8_bots ADD COLUMN avatar_face TEXT`;
    }),
  },
];
