/**
 * The lines' state: one JSON file in the state folder, which no database migration touches. A change that could not be saved fails, because a job started without its claim on
 * disk could be started again after a restart.
 */
import { O8JobLineState } from "@oper8/contracts/o8JobLine";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SubscriptionRef from "effect/SubscriptionRef";

const StateFile = Schema.fromJsonString(O8JobLineState);
const decodeState = Schema.decodeUnknownEffect(StateFile);
const encodeState = Schema.encodeEffect(StateFile);

const EMPTY: O8JobLineState = { lines: [] };

export const makeJobLineStore = Effect.fn("O8JobLineStore.make")(function* (stateDir: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const file = path.join(stateDir, "o8-job-line.json");

  const initial = yield* fs.readFileString(file).pipe(
    Effect.flatMap(decodeState),
    Effect.catch((error) =>
      Effect.gen(function* () {
        if (!(yield* fs.exists(file).pipe(Effect.orElseSucceed(() => false)))) return EMPTY;
        // Keep an unreadable file for a person to look at rather than writing over it.
        yield* Effect.logWarning("oper8 job lines could not be read; starting empty", {
          cause: error,
        });
        yield* fs.rename(file, `${file}.unreadable`).pipe(Effect.ignore);
        return EMPTY;
      }),
    ),
  );
  const ref = yield* SubscriptionRef.make(initial);
  const writes = Semaphore.makeUnsafe(1);

  const save = Effect.fn("O8JobLineStore.save")(function* (state: O8JobLineState) {
    const temporary = `${file}.tmp`;
    const json = yield* encodeState(state);
    yield* fs.makeDirectory(stateDir, { recursive: true });
    yield* fs.writeFileString(temporary, `${json}\n`);
    yield* fs.rename(temporary, file);
  });

  return {
    get: SubscriptionRef.get(ref),
    changes: SubscriptionRef.changes(ref),
    /** Saves what `change` returns, then shows it to subscribers. Changes run one at a time. */
    modify: <E>(change: (state: O8JobLineState) => Effect.Effect<O8JobLineState, E>) =>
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
