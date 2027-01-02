import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Pull from "effect/Pull";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

/** Chromium gives a player a stream in blocks of this size, and none before the block is full. */
const BLOCK_BYTES = 32 * 1024;
/** With less audio than this in its first block, the player waits for the second one anyway. */
const ENOUGH_BYTES = 10_000;
/** The pieces of one sentence arrive closer together than this; the next sentence takes longer. */
const SENTENCE_OVER = "80 millis";
const TAG_HEADER_BYTES = 10;

/** An empty ID3v2.4 tag of `size` bytes, which MP3 players skip. */
function emptyTag(size: number) {
  const tag = new Uint8Array(size);
  const content = size - TAG_HEADER_BYTES;
  tag.set([0x49, 0x44, 0x33, 4]);
  tag.set(
    [21, 14, 7, 0].map((shift) => (content >> shift) & 0x7f),
    6,
  );
  return tag;
}

/**
 * MP3 that a player can start once its first sentence is made. Speech is about 6 KB a second, so
 * without padding Chromium holds the first sentence until five seconds of speech exist.
 */
export const playsFromFirstSentence = (audio: Stream.Stream<Uint8Array>) =>
  Stream.unwrap(
    Effect.gen(function* () {
      const incoming = yield* Stream.toQueue(audio, { capacity: "unbounded" });
      const first: Array<Uint8Array> = [];
      let size = 0;
      while (size < BLOCK_BYTES) {
        const next = yield* Queue.take(incoming).pipe(
          Effect.map((bytes) => ({ bytes })),
          Pull.catchDone(() => Effect.succeed({ bytes: null })),
          size < ENOUGH_BYTES ? Effect.asSome : Effect.timeoutOption(SENTENCE_OVER),
        );
        if (Option.isNone(next)) break;
        const { bytes } = next.value;
        if (!bytes) return Stream.fromIterable(first);
        first.push(bytes);
        size += bytes.length;
      }
      const missing = BLOCK_BYTES - size;
      if (missing > 0)
        first.unshift(emptyTag(missing < TAG_HEADER_BYTES ? missing + BLOCK_BYTES : missing));
      return Stream.concat(Stream.fromIterable(first), Stream.fromQueue(incoming));
    }),
  );
