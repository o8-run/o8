import {
  DEFAULT_O8_REPLY_STYLE_SETTINGS,
  O8ReplyStyleError,
  O8ReplyStyleSettings,
} from "@oper8/contracts/o8ReplyStyle";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import { registerO8TurnContextResolver, ServerConfig } from "../o8/extensionApi.ts";
import { O8_REPLY_STYLE_TEXT } from "./replyStyleText.ts";

const SETTINGS_FILENAME = "o8-reply-style.json";
const SettingsJson = Schema.fromJsonString(O8ReplyStyleSettings);
const decodeSettings = Schema.decodeUnknownOption(SettingsJson);
const encodeSettings = Schema.encodeEffect(SettingsJson);

export class ReplyStyleService extends Context.Service<
  ReplyStyleService,
  {
    readonly subscribe: Stream.Stream<O8ReplyStyleSettings>;
    readonly update: (
      input: O8ReplyStyleSettings,
    ) => Effect.Effect<O8ReplyStyleSettings, O8ReplyStyleError>;
  }
>()("oper8/o8ReplyStyle/ReplyStyleService") {}

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const sql = yield* SqlClient.SqlClient;
  const config = yield* ServerConfig.ServerConfig;
  const settingsPath = path.join(config.baseDir, SETTINGS_FILENAME);

  const saved = yield* fs.readFileString(settingsPath).pipe(
    Effect.map((raw) => decodeSettings(raw)),
    Effect.orElseSucceed(() => undefined),
  );
  const state = yield* Ref.make(
    saved?._tag === "Some" ? saved.value : DEFAULT_O8_REPLY_STYLE_SETTINGS,
  );
  const hub = yield* PubSub.sliding<O8ReplyStyleSettings>(16);

  // Subagents and delegated tasks report to another agent, which needs their full detail.
  const isAgentDriven = Effect.fn("O8ReplyStyle.isAgentDriven")(function* (threadId: string) {
    const rows = yield* sql<{ readonly relationship: string | null; readonly delegated: unknown }>`
      SELECT
        json_extract(payload_json, '$.lineage.relationshipToParent') AS relationship,
        json_extract(payload_json, '$.delegatedFrom') AS delegated
      FROM orchestration_v2_projection_threads
      WHERE thread_id = ${threadId}
      LIMIT 1
    `;
    const row = rows[0];
    return row !== undefined && (row.relationship === "subagent" || row.delegated != null);
  });

  const unregister = registerO8TurnContextResolver("o8.reply-style", (input) =>
    Effect.gen(function* () {
      if (!(yield* Ref.get(state)).enabled) return undefined;
      if (yield* isAgentDriven(input.threadId)) return undefined;
      return O8_REPLY_STYLE_TEXT;
    }).pipe(Effect.orElseSucceed(() => undefined)),
  );
  yield* Effect.addFinalizer(() => Effect.sync(unregister));

  const update = Effect.fn("O8ReplyStyle.update")(function* (input: O8ReplyStyleSettings) {
    const next: O8ReplyStyleSettings = { enabled: input.enabled };
    yield* encodeSettings(next).pipe(
      Effect.tap(() => fs.makeDirectory(path.dirname(settingsPath), { recursive: true })),
      Effect.flatMap((json) => fs.writeFileString(settingsPath, `${json}\n`)),
      Effect.tapError((cause) => Effect.logWarning("oper8 reply style save failed", { cause })),
      Effect.mapError(() => new O8ReplyStyleError({ message: "Could not save the reply style." })),
    );
    yield* Ref.set(state, next);
    yield* PubSub.publish(hub, next);
    return next;
  });

  const subscribe = Stream.unwrap(
    Ref.get(state).pipe(
      Effect.map((current) => Stream.concat(Stream.make(current), Stream.fromPubSub(hub))),
    ),
  );

  return ReplyStyleService.of({ subscribe, update });
});

export const layer = Layer.effect(ReplyStyleService, make);
