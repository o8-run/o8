import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import type * as Cause from "effect/Cause";
import { expect } from "vite-plus/test";

import { playsFromFirstSentence } from "./firstSentence.ts";
import { mp3FrameAt } from "./synthesisTimings.ts";

/** 48 kbps at 24 kHz, as Kokoro's speech is encoded. */
const frames = (count: number) => {
  const bytes = new Uint8Array(144 * count);
  for (let at = 0; at < bytes.length; at += 144) bytes.set([0xff, 0xf3, 0x64, 0xc4], at);
  return bytes;
};
const size = (chunks: ReadonlyArray<Uint8Array>) =>
  chunks.reduce((total, { length }) => total + length, 0);

it.live("hands over a full block as soon as the first sentence is made", () =>
  Effect.gen(function* () {
    const source = yield* Queue.unbounded<Uint8Array, Cause.Done>();
    const received = yield* Queue.unbounded<Uint8Array>();
    const playing = yield* playsFromFirstSentence(Stream.fromQueue(source)).pipe(
      Stream.runForEach((bytes) => Queue.offer(received, bytes)),
      Effect.forkChild,
    );
    for (const piece of [frames(40), frames(40)]) yield* Queue.offer(source, piece);
    const first = yield* Queue.takeAll(received);
    expect(size(first)).toBe(32 * 1024);
    // The padding is a tag, so the speech still starts at its first frame.
    expect(mp3FrameAt(Uint8Array.from(first.flatMap((bytes) => [...bytes])), 0)).toEqual({
      offset: 32 * 1024 - 80 * 144,
      seconds: 0,
    });
    yield* Queue.offer(source, frames(3));
    yield* Queue.end(source);
    yield* Fiber.join(playing);
    expect(size(yield* Queue.takeAll(received))).toBe(3 * 144);
  }),
);

it.effect("leaves speech that is already finished as it is", () =>
  Effect.gen(function* () {
    const sent = yield* Stream.runCollect(playsFromFirstSentence(Stream.make(frames(90))));
    expect(size(sent)).toBe(90 * 144);
  }),
);
