/**
 * The review loop's state: one JSON file in the state folder, which no database migration
 * touches. Every change is written before it is published to subscribers.
 */
import { O8ReviewLoopState } from "@oper8/contracts/o8ReviewLoop";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

const decodeState = Schema.decodeUnknownEffect(Schema.fromJsonString(O8ReviewLoopState));
const encodeState = Schema.encodeEffect(Schema.fromJsonString(O8ReviewLoopState));

/** Where the review loop is kept, in the state folder. */
export const REVIEW_LOOP_FILE = "o8-review-loop.json";

const EMPTY: O8ReviewLoopState = { projects: [], loops: [] };

export interface ReviewLoopStore {
  readonly get: Effect.Effect<O8ReviewLoopState>;
  readonly changes: Stream.Stream<O8ReviewLoopState>;
  /** Applies `change` and saves the result; changes run one at a time. */
  readonly modify: <A, E>(
    change: (state: O8ReviewLoopState) => Effect.Effect<readonly [A, O8ReviewLoopState], E>,
  ) => Effect.Effect<A, E>;
}

export const makeReviewLoopStore = Effect.fn("O8ReviewLoopStore.make")(function* (
  stateDir: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const file = path.join(stateDir, REVIEW_LOOP_FILE);

  const initial = yield* fs.readFileString(file).pipe(
    Effect.flatMap(decodeState),
    Effect.catch((error) =>
      Effect.gen(function* () {
        if (!(yield* fs.exists(file).pipe(Effect.orElseSucceed(() => false)))) return EMPTY;
        // Keep an unreadable file for a person to look at rather than writing over it.
        yield* Effect.logWarning("oper8 review loop state could not be read; starting empty", {
          cause: error,
        });
        yield* fs.rename(file, `${file}.unreadable`).pipe(Effect.ignore);
        return EMPTY;
      }),
    ),
  );
  const ref = yield* SubscriptionRef.make(initial);
  const writes = Semaphore.makeUnsafe(1);

  const save = (state: O8ReviewLoopState) =>
    encodeState(state).pipe(
      Effect.flatMap((json) => {
        const temporary = `${file}.tmp`;
        return fs
          .makeDirectory(stateDir, { recursive: true })
          .pipe(
            Effect.andThen(fs.writeFileString(temporary, `${json}\n`)),
            Effect.andThen(fs.rename(temporary, file)),
          );
      }),
      Effect.catch((error) =>
        Effect.logWarning("oper8 review loop state could not be saved", { cause: error }),
      ),
    );

  const store: ReviewLoopStore = {
    get: SubscriptionRef.get(ref),
    changes: SubscriptionRef.changes(ref),
    modify: (change) =>
      writes.withPermits(1)(
        Effect.gen(function* () {
          const [result, next] = yield* change(yield* SubscriptionRef.get(ref));
          yield* save(next);
          yield* SubscriptionRef.set(ref, next);
          return result;
        }),
      ),
  };
  return store;
});
