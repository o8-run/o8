import type { EnvironmentId } from "@oper8/contracts/baseSchemas";
import {
  DEFAULT_READ_ALOUD_SETTINGS,
  type ReadAloudSettings,
  type SpeechSynthesisCatalog,
} from "@oper8/contracts/readAloud";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

class LocalVoicesError extends Schema.TaggedError<LocalVoicesError>()("LocalVoicesError", {
  cause: Schema.Defect(),
}) {}

/**
 * How replies are read for someone who never chose: by the computer's own Kokoro as Heart, which
 * needs no sign-in or key and costs nothing. Null while that computer does not have it installed.
 */
function offeredReadAloudSettings(
  environmentId: EnvironmentId,
  catalog: SpeechSynthesisCatalog,
): ReadAloudSettings | null {
  const model = catalog.models.find((entry) => entry.id === "kokoro-82m");
  if (model?.install?.state !== "installed" || !model.voices.includes("af_heart")) return null;
  return {
    ...DEFAULT_READ_ALOUD_SETTINGS,
    provider: "local",
    environmentId,
    model: model.id,
    voice: "af_heart",
    speed: 1.25,
  };
}

/**
 * How this device reads replies aloud, by the computer a reply came from, or with null for places
 * that belong to none, such as Settings. A device that never chose uses the free voice that
 * computer offers, or the first one's that offers any. Off, once chosen, stays off.
 */
export function createReadAloudSettingsAtoms<Connection>(options: {
  readonly preferences: Atom.Atom<
    AsyncResult.AsyncResult<{ readonly readAloud?: ReadAloudSettings }, unknown>
  >;
  readonly computers: Atom.Atom<ReadonlyMap<EnvironmentId, unknown>>;
  readonly connection: (environmentId: EnvironmentId) => Atom.Atom<Option.Option<Connection>>;
  readonly localVoices: (
    connection: Connection,
    signal: AbortSignal,
  ) => Promise<SpeechSynthesisCatalog>;
}) {
  const offered = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get) =>
      Option.match(get(options.connection(environmentId)), {
        // Never settling keeps the last answer, so replies keep their button while it is away.
        onNone: () => Effect.never,
        onSome: (connection) =>
          Effect.tryPromise({
            try: (signal) => options.localVoices(connection, signal),
            catch: (cause) => new LocalVoicesError({ cause }),
          }).pipe(
            Effect.retry({ times: 2 }),
            Effect.map((catalog) => offeredReadAloudSettings(environmentId, catalog)),
          ),
      }),
    ).pipe(Atom.keepAlive, Atom.withLabel(`offered-read-aloud:${environmentId}`)),
  );
  return Atom.family((environmentId: EnvironmentId | null) =>
    Atom.make((get) => {
      const preferences = get(options.preferences);
      if (!AsyncResult.isSuccess(preferences)) return DEFAULT_READ_ALOUD_SETTINGS;
      if (preferences.value.readAloud) return preferences.value.readAloud;
      for (const computer of environmentId ? [environmentId] : get(options.computers).keys()) {
        const settings = Option.getOrNull(AsyncResult.value(get(offered(computer))));
        if (settings) return settings;
      }
      return DEFAULT_READ_ALOUD_SETTINGS;
    }),
  );
}
