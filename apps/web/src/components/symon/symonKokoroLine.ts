import type { PreparedConnection } from "@oper8/client-runtime/connection";
import { createTimedWords } from "@oper8/client-runtime/read-aloud";
import {
  createSymonLocalCall,
  getSpeechSynthesisTimings,
  prepareSpeechSynthesis,
  requestSymonTalk,
  startSpeechSynthesis,
  SYMON_KOKORO,
  SymonCallFailed,
  type SymonCallEars,
  type SymonCallFailure,
  type SymonCallLine,
  type SymonCallMouth,
  type SymonLocalCallPhase,
  type VoiceTranscriber,
} from "@oper8/client-runtime/voice-input";

import { randomUUID } from "../../lib/utils";
import workletUrl from "../../speech/pcmWorklet.ts?worker&url";
import { runEnvironmentSpeech } from "../../speech/runEnvironmentSpeech";
import { openCallMicrophone } from "./symonLiveLine";

const START_MOST_MS = 25_000;

/** Kokoro on the computer, played as it is made. */
function kokoroMouth(prepared: PreparedConnection): SymonCallMouth {
  const audio = new Audio();
  audio.crossOrigin = "anonymous";
  let level = 0;
  return {
    level: () => level,
    speak: async (text, signal, onStart) => {
      const speech = await runEnvironmentSpeech(
        startSpeechSynthesis(prepared, "local", { text, ...SYMON_KOKORO }),
        { signal },
      );
      if (signal.aborted) return;
      const over = Promise.withResolvers<void>();
      const fail = () => over.reject(new Error("Could not play the generated speech."));
      const late = setTimeout(fail, START_MOST_MS);
      const timed = createTimedWords({
        text,
        load: (after, levelsAfter, loading) =>
          runEnvironmentSpeech(
            getSpeechSynthesisTimings(prepared, speech.token, after, levelsAfter),
            { signal: loading },
          ),
        clock: () => ({ seconds: audio.currentTime, rate: 1, playing: !audio.paused }),
        levels: true,
      });
      timed.followLevels((next) => {
        level = next;
      });
      const stop = () => over.resolve();
      signal.addEventListener("abort", stop);
      audio.onplaying = () => {
        clearTimeout(late);
        onStart();
      };
      audio.onended = stop;
      audio.onerror = fail;
      try {
        audio.src = speech.url;
        audio.play().catch(() => {
          if (!signal.aborted) fail();
        });
        await over.promise;
      } finally {
        clearTimeout(late);
        signal.removeEventListener("abort", stop);
        timed.stop();
        level = 0;
        audio.onplaying = audio.onended = audio.onerror = null;
        audio.pause();
        audio.removeAttribute("src");
        audio.load();
      }
    },
  };
}

/** One microphone for the whole call, whose words are read one sentence at a time. */
async function openEars(
  transcriber: VoiceTranscriber,
  onLost: () => void,
): Promise<
  SymonCallEars & {
    readonly setEnabled: (enabled: boolean) => void;
    readonly close: () => void;
  }
> {
  const microphone = await openCallMicrophone();
  const context = new AudioContext();
  let level = 0;
  let chunks: Array<Float32Array<ArrayBuffer>> = [];
  let turn: (Parameters<SymonCallEars["start"]>[0] & { readonly stopped: AbortController }) | null =
    null;
  /** A finished sentence whose words are on their way. */
  let reading: AbortController | null = null;
  let closed = false;
  const cancel = () => {
    turn?.stopped.abort();
    reading?.abort();
    turn = reading = null;
    chunks = [];
  };
  const close = () => {
    closed = true;
    cancel();
    for (const track of microphone.getTracks()) track.stop();
    void context.close();
  };
  try {
    await context.audioWorklet.addModule(workletUrl);
    const node = new AudioWorkletNode(context, "oper8-pcm-capture", { channelCount: 1 });
    node.port.onmessage = ({ data }: MessageEvent<Float32Array<ArrayBuffer> | number>) => {
      if (typeof data === "number") level = data;
      else if (turn && data instanceof Float32Array) chunks.push(data);
    };
    context.createMediaStreamSource(microphone).connect(node);
    // The processor emits silence, keeping the graph active without playing the microphone.
    node.connect(context.destination);
    await context.resume();
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- AudioWorklet MessagePorts do not accept a target origin
    node.port.postMessage("start");
  } catch {
    close();
    throw new SymonCallFailed({ reason: "microphone" });
  }
  for (const track of microphone.getTracks())
    track.addEventListener("ended", () => {
      if (!closed) onLost();
    });

  return {
    start: (handlers) => {
      cancel();
      turn = { ...handlers, stopped: new AbortController() };
    },
    finish: () => {
      const mine = turn;
      if (!mine) return;
      const { signal } = mine.stopped;
      const recording = URL.createObjectURL(new Blob(chunks, { type: "application/octet-stream" }));
      turn = null;
      chunks = [];
      reading = mine.stopped;
      void transcriber
        .prepare({ signal })
        .then((prepared) => prepared.transcribe(recording, { signal }))
        .then(
          (text) => {
            if (!signal.aborted) mine.onHeard(text);
          },
          () => {
            if (!signal.aborted) mine.onFail("no-words");
          },
        )
        .finally(() => URL.revokeObjectURL(recording));
    },
    cancel,
    level: () => level,
    setEnabled: (enabled) => {
      for (const track of microphone.getTracks()) track.enabled = enabled;
    },
    close,
  };
}

/** A call that costs nothing: dictation hears, his own brain answers, and Kokoro speaks. */
export async function openSymonKokoroLine(input: {
  readonly prepared: PreparedConnection;
  /** The key's own recordings, or what turns speech into words; null when nothing here can. */
  readonly hears: SymonCallEars | VoiceTranscriber | null;
  readonly onOpen: () => void;
  readonly onEvent: (event: Record<string, unknown>) => void;
  readonly onPhase: (phase: SymonLocalCallPhase) => void;
  readonly onFail: (reason: SymonCallFailure) => void;
}): Promise<SymonCallLine> {
  const { prepared, hears } = input;
  if (!hears) throw new SymonCallFailed({ reason: "no-words" });
  // Loading the model takes a second or two, which his first words should not wait for.
  void runEnvironmentSpeech(prepareSpeechSynthesis(prepared, SYMON_KOKORO.model)).catch(
    () => undefined,
  );
  const byKey = "finish" in hears;
  const ears = byKey
    ? { ...hears, setEnabled: () => {}, close: () => {} }
    : await openEars(hears, () => input.onFail("microphone"));
  input.onOpen();
  const callId = randomUUID();
  const call = createSymonLocalCall({
    ears,
    pushToTalk: byKey,
    mouth: kokoroMouth(prepared),
    talk: (lines) => runEnvironmentSpeech(requestSymonTalk(prepared, callId, lines)),
    newId: randomUUID,
    onEvent: input.onEvent,
    onPhase: input.onPhase,
    onFail: (_message, reason) => input.onFail(reason),
  });
  return {
    ...call,
    setMicEnabled: (enabled) => {
      ears.setEnabled(enabled);
      call.setMicEnabled(enabled);
    },
    close: () => {
      call.close();
      ears.close();
    },
  };
}
