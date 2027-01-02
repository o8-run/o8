import {
  isSpeechModelBusyError,
  SymonCallFailed,
  VoiceTranscriptionError,
} from "@oper8/client-runtime/voice-input";
import * as Schema from "effect/Schema";

import type { Hearing } from "../symon/symonCall";

/** One press of a key: recorded from the start, and read as soon as it is let go. */
export interface PressRecording {
  /** Resolves once the microphone records, rejects when nothing can, and waits forever if cancelled. */
  readonly started: Promise<void>;
  /** Closes the microphone. Its words, or nothing when there were none. */
  readonly words: () => Promise<string>;
  /** Closes the microphone and forgets the sound. */
  readonly cancel: () => void;
  /** Loudness now, 0 to 1. */
  readonly level: () => number;
}

const isSymonCallFailed = Schema.is(SymonCallFailed);
const isVoiceTranscriptionError = Schema.is(VoiceTranscriptionError);

/** A question from macOS that nobody answers would hold up everything said after it. */
const OPEN_MOST_MS = 8_000;
const BUSY_RETRY_MS = 150;
const BUSY_MOST_MS = 30_000;

/** Speech is read one recording at a time: the next one is refused until the last is done. */
async function onceItIsFree(read: () => Promise<string>, signal: AbortSignal) {
  const until = performance.now() + BUSY_MOST_MS;
  for (;;) {
    try {
      return await read();
    } catch (error) {
      const isBusy = isVoiceTranscriptionError(error) && isSpeechModelBusyError(error.cause);
      if (!isBusy || performance.now() > until) throw error;
      await new Promise((resolve) => setTimeout(resolve, BUSY_RETRY_MS));
      signal.throwIfAborted();
    }
  }
}

/** Why `started` rejected: no microphone to use, or nothing here that turns speech into words. */
export const isNoHearing = (error: unknown) =>
  isSymonCallFailed(error) && error.reason === "no-words";

/** Two presses can overlap: one is still being read while the next one records. */
export function recordPress(findHearing: Promise<Hearing | null>): PressRecording {
  const abort = new AbortController();
  const { signal } = abort;
  let level = 0;
  let words: Promise<string> | null = null;

  const cancelled = new Promise<never>((_, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
  cancelled.catch(() => {});
  const opened = findHearing.then(async (hearing) => {
    if (!hearing) throw new SymonCallFailed({ reason: "no-words" });
    const microphone = hearing({
      onLevel: (next) => {
        level = next;
      },
      onError: () => {},
    });
    signal.addEventListener("abort", microphone.cancelRecording, { once: true });
    const reader = await microphone.transcriber.prepare({ signal });
    await microphone.recorder.prepareToRecordAsync(signal);
    microphone.recorder.record();
    return { microphone, reader };
  });
  const started = opened.then(
    () => undefined,
    (error: unknown) => (signal.aborted ? new Promise<never>(() => {}) : Promise.reject(error)),
  );
  // Whoever cares listens to `started`; a dropped press has nobody left to tell.
  started.catch(() => {});

  const read = async () => {
    const tooLate = setTimeout(() => abort.abort(), OPEN_MOST_MS);
    const { microphone, reader } = await Promise.race([opened, cancelled]).finally(() =>
      clearTimeout(tooLate),
    );
    await microphone.recorder.stop();
    signal.throwIfAborted();
    if (reader.streaming) return reader.streaming.finish({ signal });
    const { uri } = microphone.recorder;
    if (!uri) return "";
    try {
      return await onceItIsFree(() => reader.transcribe(uri, { signal }), signal);
    } finally {
      microphone.deleteRecording(uri);
    }
  };

  return {
    started,
    words: () => {
      words ??= read().then((text) => text.trim());
      words.catch(() => {});
      return words;
    },
    cancel: () => abort.abort(),
    level: () => (words || signal.aborted ? 0 : level),
  };
}

const TONES = [523.25, 783.99];
const TONE_S = 0.07;
const LOUDNESS = 0.05;

/** Two soft notes: the microphone is open, talk now. */
export function playTalkNow() {
  const context = new AudioContext();
  const gain = context.createGain();
  gain.connect(context.destination);
  for (const [index, pitch] of TONES.entries()) {
    const from = context.currentTime + index * TONE_S;
    const tone = context.createOscillator();
    tone.frequency.value = pitch;
    tone.connect(gain);
    gain.gain.setValueAtTime(0, from);
    gain.gain.linearRampToValueAtTime(LOUDNESS, from + 0.01);
    gain.gain.linearRampToValueAtTime(0, from + TONE_S);
    tone.start(from);
    tone.stop(from + TONE_S);
    if (index === TONES.length - 1) tone.onended = () => void context.close();
  }
}
