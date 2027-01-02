import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import type { O8FeatureMigration } from "../o8/extensionApi.ts";

export const O8_OUTSIDE_APPS_MIGRATIONS: ReadonlyArray<O8FeatureMigration> = [
  {
    owner: "o8.outside-apps",
    id: 1,
    name: "create_outside_app_chats",
    run: Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`
        CREATE TABLE IF NOT EXISTS o8_outside_app_chats (
          thread_id TEXT PRIMARY KEY,
          first_at TEXT NOT NULL
        )
      `;
    }),
  },
];
