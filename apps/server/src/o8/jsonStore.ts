/**
 * A feature's state as one JSON file in the state folder, which no database migration touches.
 * A change that could not be saved fails, so what is shown is always what a restart reads back.
 */
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SubscriptionRef from "effect/SubscriptionRef";

export const makeJsonStore = Effect.fn("O8JsonStore.make")(function* <A, I>(input: {
  readonly stateDir: string;
  readonly fileName: string;
  readonly schema: Schema.Codec<A, I>;
  readonly empty: A;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const file = path.join(input.stateDir, input.fileName);
  const StateFile = Schema.fromJsonString(input.schema);
  const decodeState = Schema.decodeUnknownEffect(StateFile);
  const encodeState = Schema.encodeEffect(StateFile);

  const initial = yield* fs.readFileString(file).pipe(
    Effect.flatMap(decodeState),
    Effect.catch((error) =>
      Effect.gen(function* () {
        if (!(yield* fs.exists(file).pipe(Effect.orElseSucceed(() => false)))) return input.empty;
        // Keep an unreadable file for a person to look at rather than writing over it.
        yield* Effect.logWarning("oper8 state could not be read; starting empty", {
          file: input.fileName,
          cause: error,
        });
        yield* fs.rename(file, `${file}.unreadable`).pipe(Effect.ignore);
        return input.empty;
      }),
    ),
  );
  const ref = yield* SubscriptionRef.make(initial);
  const writes = Semaphore.makeUnsafe(1);

  const save = Effect.fn("O8JsonStore.save")(function* (state: A) {
    const temporary = `${file}.tmp`;
    const json = yield* encodeState(state);
    yield* fs.makeDirectory(input.stateDir, { recursive: true });
    yield* fs.writeFileString(temporary, `${json}\n`);
    yield* fs.rename(temporary, file);
  });

  return {
    get: SubscriptionRef.get(ref),
    changes: SubscriptionRef.changes(ref),
    /** Saves what `change` returns, then shows it to subscribers. Changes run one at a time. */
    modify: <E>(change: (state: A) => Effect.Effect<A, E>) =>
      writes.withPermits(1)(
        Effect.gen(function* () {
          const state = yield* SubscriptionRef.get(ref);
          const next = yield* change(state);
          if (next === state) return;
          yield* save(next);
          yield* SubscriptionRef.set(ref, next);
        }).pipe(Effect.uninterruptible),
      ),
  };
});
