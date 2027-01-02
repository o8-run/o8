import type { VoiceTranscriber } from "@oper8/client-runtime/voice-input";
import type { O8DrawTalkHearing, O8DrawTalkMark } from "@oper8/contracts/o8DrawTalk";

import { chooseRecordingMicrophone } from "../../speech/browserMicrophones";
import { createBrowserPcmCapture } from "../../speech/browserPcmCapture";
import { type Moment, momentsOf, soundPerMark } from "./matchWords";

const OFF: O8DrawTalkHearing = { state: "off", level: 0 };

export interface DrawTalkEars {
  /** Closes the microphone and writes down what was said at each mark, or null when nothing was heard. */
  readonly finish: (
    marks: Promise<ReadonlyArray<O8DrawTalkMark>>,
  ) => Promise<ReadonlyArray<string> | null>;
  /** The same for a movie, where words without a mark have a time of their own too. */
  readonly finishMovie: (marks: Promise<ReadonlyArray<O8DrawTalkMark>>) => Promise<{
    readonly moments: ReadonlyArray<Moment>;
    readonly words: ReadonlyArray<string>;
  } | null>;
  /** Closes the microphone and forgets the sound. */
  readonly cancel: () => void;
}

/**
 * Records from now on, and only in memory. Without a microphone or a recogniser it reports that it
 * is not listening and drawing goes on.
 */
export function openDrawTalkEars(
  findTranscriber: () => Promise<VoiceTranscriber | null>,
  onHearing: (hearing: O8DrawTalkHearing) => void,
): DrawTalkEars {
  const abort = new AbortController();
  let startedAt = 0;
  let deaf = false;
  const cancel = () => {
    deaf = true;
    // Also turns away a microphone that is still opening.
    abort.abort();
    capture.cancelRecording();
  };
  const goDeaf = () => {
    if (deaf) return;
    cancel();
    onHearing(OFF);
  };
  const capture = createBrowserPcmCapture(
    {
      getMicrophoneId: chooseRecordingMicrophone,
      onLevel: (level) => {
        if (startedAt > 0 && !deaf) onHearing({ state: "listening", level });
      },
      onError: goDeaf,
    },
    () => Promise.reject(new Error("Draw and talk writes the sound down after recording.")),
  );
  const transcriber = findTranscriber().catch(() => null);
  // Nobody could write the sound down, so the microphone closes again.
  void transcriber.then((found) => found === null && goDeaf());
  const open = async () => {
    await capture.recorder.prepareToRecordAsync(abort.signal);
    capture.recorder.record();
    startedAt = Date.now();
    onHearing({ state: "listening", level: 0 });
  };
  const opened = open().catch(goDeaf);

  const write = async (
    samples: Float32Array<ArrayBuffer>,
    marks: ReadonlyArray<Pick<O8DrawTalkMark, "startedAt" | "endedAt">>,
  ) => {
    const recogniser = await transcriber;
    const sounds = marks.length === 0 ? [samples] : soundPerMark(samples, startedAt, marks);
    const words: Array<string> = [];
    for (const sound of sounds)
      words.push(sound && recogniser ? await hear(recogniser, sound) : "");
    return words;
  };

  const heard = async () => {
    if (startedAt === 0) cancel();
    await opened;
    if (deaf) return null;
    await capture.recorder.stop();
    const { uri } = capture.recorder;
    if (!uri) return null;
    const samples = fetch(uri).then(async (sound) => new Float32Array(await sound.arrayBuffer()));
    return samples.finally(() => capture.deleteRecording(uri));
  };

  return {
    cancel,
    finish: async (marks) => {
      const samples = await heard();
      return samples && write(samples, await marks);
    },
    finishMovie: async (marks) => {
      const samples = await heard();
      if (!samples) return null;
      const moments = momentsOf(samples, startedAt, await marks);
      return { moments, words: moments.length > 0 ? await write(samples, moments) : [] };
    },
  };
}

async function hear(transcriber: VoiceTranscriber, sound: Float32Array<ArrayBuffer>) {
  const { signal } = new AbortController();
  const uri = URL.createObjectURL(new Blob([sound], { type: "application/octet-stream" }));
  const written = async () => {
    const prepared = await transcriber.prepare({ signal });
    return prepared.transcribe(uri, { signal });
  };
  return written().finally(() => URL.revokeObjectURL(uri));
}
