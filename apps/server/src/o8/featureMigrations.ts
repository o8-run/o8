import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import { O8_BOTS_MIGRATIONS } from "../o8Bots/migrations.ts";
import { O8_OUTSIDE_APPS_MIGRATIONS } from "../o8OutsideApps/migrations.ts";
import type { O8FeatureMigration } from "./extensionApi.ts";

// Kept apart from serverExtensions.ts: database setup loads this, and importing the whole
// extension surface from there formed a cycle back through the CLI that broke the server at boot.

/**
 * Runs feature-owned SQLite migrations tracked in `o8_feature_migrations`, completely
 * separate from the sequential migration numbers, so the two never collide.
 */
export const runO8FeatureMigrations = Effect.fn("O8Extension.runFeatureMigrations")(function* (
  migrations: ReadonlyArray<O8FeatureMigration>,
): Effect.fn.Return<ReadonlyArray<string>, SqlError.SqlError, SqlClient.SqlClient> {
  if (migrations.length === 0) return [];
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE IF NOT EXISTS o8_feature_migrations (
      owner TEXT NOT NULL,
      id INTEGER NOT NULL,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL,
      PRIMARY KEY (owner, id)
    )
  `;
  const existing = yield* sql<{ readonly owner: string; readonly id: number }>`
    SELECT owner, id FROM o8_feature_migrations
  `;
  const applied = new Set(existing.map((row) => `${row.owner}:${row.id}`));
  const sorted = [...migrations].toSorted((a, b) =>
    a.owner === b.owner ? a.id - b.id : a.owner.localeCompare(b.owner),
  );
  const ran: Array<string> = [];
  for (const migration of sorted) {
    const key = `${migration.owner}:${migration.id}`;
    if (applied.has(key)) continue;
    yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* migration.run;
        const appliedAt = DateTime.formatIso(yield* DateTime.now);
        yield* sql`
          INSERT INTO o8_feature_migrations (owner, id, name, applied_at)
          VALUES (${migration.owner}, ${migration.id}, ${migration.name}, ${appliedAt})
        `;
      }),
    );
    applied.add(key);
    ran.push(`${migration.owner}/${migration.id}_${migration.name}`);
  }
  return ran;
});

/**
 * All feature-owned SQLite migrations registered by oper8 extensions.
 * Tracked in `o8_feature_migrations`, apart from the sequential migration numbers.
 */
export const O8_FEATURE_MIGRATIONS: ReadonlyArray<O8FeatureMigration> = [
  ...O8_BOTS_MIGRATIONS,
  ...O8_OUTSIDE_APPS_MIGRATIONS,
];

export const runRegisteredO8Migrations = Effect.fn("O8Extensions.runMigrations")(function* () {
  return yield* runO8FeatureMigrations(O8_FEATURE_MIGRATIONS);
});
