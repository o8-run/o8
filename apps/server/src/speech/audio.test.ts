import { expect, it } from "vite-plus/test";
import { createSpeechAudio } from "./audio.ts";

const frame = 512;
const make = (overrides = {}) =>
  createSpeechAudio({
    frameSamples: frame,
    filterSilence: true,
    nativeStreaming: false,
    longForm: false,
    maxAudioMs: 0,
    ...overrides,
  });
const frames = (count: number) =>
  Float32Array.from({ length: count * frame }, (_, i) => (Math.floor(i / frame) + 1) / 1000);
const seconds = (n: number) => Math.floor((n * 16000) / frame);

it("retains pre-roll, onset and offline/streaming tails without duplicating edges", () => {
  for (const nativeStreaming of [false, true]) {
    const audio = make({ nativeStreaming });
    const pcm = frames(100);
    const chunks: Float32Array[] = [];
    for (let i = 0; i < 100; i++) {
      audio.append(pcm.subarray(i * frame, (i + 1) * frame));
      audio.score(i, [i >= 20 && i < 24 ? 0.9 : 0]);
      chunks.push(...audio.take());
    }
    chunks.push(...audio.take(true));
    const retained = chunks.flatMap((chunk) => [...chunk]);
    expect(retained).toEqual([
      ...pcm.subarray(6 * frame, (24 + (nativeStreaming ? 52 : 15)) * frame),
    ]);
  }
});

it("plans at pauses while recording and preserves ordered audio and final tails", () => {
  const audio = make({ filterSilence: false });
  const pcm = frames(seconds(100));
  const chunks: Float32Array[] = [];
  for (let start = 0; start < pcm.length; start += frame * 7) {
    const piece = pcm.subarray(start, start + frame * 7);
    audio.append(piece);
    audio.score(
      start / frame,
      Array.from({ length: piece.length / frame }, (_, i) => {
        const t = ((start / frame + i) * frame) / 16000;
        return (t >= 28 && t < 29) || (t >= 55 && t < 56) ? 0 : 1;
      }),
    );
    chunks.push(...audio.take());
  }
  expect(chunks.length).toBeGreaterThan(0);
  expect(chunks[0]!.length / 16000).toBeCloseTo(28.5, 1);
  chunks.push(...audio.take(true));
  expect(Float32Array.from(chunks.flatMap((chunk) => [...chunk]))).toEqual(pcm);
  expect(chunks.every((chunk) => chunk.length <= 40 * 16000)).toBe(true);
  expect(chunks.at(-1)!.length).toBeGreaterThanOrEqual(5 * 16000);
});

it("hands over each phrase at its pause, so only the last one waits for Stop", () => {
  const audio = make({ filterSilence: false, longForm: true, atPauses: true });
  const pcm = frames(seconds(14));
  const isQuiet = (t: number) => (t >= 3 && t < 3.6) || (t >= 8 && t < 8.3) || (t >= 9 && t < 9.3);
  const chunks: Float32Array[] = [];
  for (let i = 0; i * frame < pcm.length; i++) {
    audio.append(pcm.subarray(i * frame, (i + 1) * frame));
    audio.score(i, [isQuiet((i * frame) / 16000) ? 0 : 1]);
    chunks.push(...audio.take());
  }
  // The short pause at 9 s comes too soon after the one at 8 s.
  expect(chunks.map((chunk) => Math.round(chunk.length / 1600) / 10)).toEqual([3.2, 4.9]);
  chunks.push(...audio.take(true));
  expect(Float32Array.from(chunks.flatMap((chunk) => [...chunk]))).toEqual(pcm);

  // Quiet after the last phrase is never read on its own: it turns into words nobody said.
  audio.append(pcm.subarray(0, 40 * frame));
  audio.score(pcm.length / frame, new Array(40).fill(0));
  expect(audio.take(true)).toEqual([]);
});
