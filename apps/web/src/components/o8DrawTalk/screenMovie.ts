import { chooseRecordingMicrophone } from "../../speech/browserMicrophones";
import { requestMicrophone } from "../../speech/requestMicrophone";

const LONGEST_EDGE = 1_920;
const FRAMES_PER_SECOND = 15;
const BITS_PER_SECOND = 2_500_000;
/** A message takes files up to 50 MB. */
const FULL_BYTES = 46 * 1_024 * 1_024;
/** Sound an iPhone plays too comes first. */
const FORMATS = [
  "video/mp4;codecs=avc1.640033,mp4a.40.2",
  "video/mp4;codecs=avc1.640033,opus",
  "video/mp4",
];

export interface ScreenMovie {
  /** While true nothing goes into the movie. */
  readonly pause: (paused: boolean) => void;
  readonly finish: () => Promise<{
    readonly movie: Blob;
    /** Milliseconds into the movie, for a time on the clock. */
    readonly inMovie: (time: number) => number;
  }>;
  readonly cancel: () => void;
}

/** Electron's own way to name a screen; the web's way would ask which one to share. */
const screenOnly = (source: string) =>
  ({
    mandatory: {
      chromeMediaSource: "desktop",
      chromeMediaSourceId: source,
      maxWidth: LONGEST_EDGE,
      maxHeight: LONGEST_EDGE,
      maxFrameRate: FRAMES_PER_SECOND,
    },
  }) as MediaTrackConstraints;

/** Makes a movie of a screen, with the person's voice when there is a microphone to hear it. */
export function openScreenMovie(
  source: string,
  {
    withVoice,
    onRecording,
    onEnded,
  }: {
    readonly withVoice: boolean;
    readonly onRecording: () => void;
    /** The movie is as large as a message takes, or the screen went away: time to finish. */
    readonly onEnded: () => void;
  },
): ScreenMovie {
  const abort = new AbortController();
  const tracks: Array<MediaStreamTrack> = [];
  const chunks: Array<Blob> = [];
  const pauses: Array<{ readonly from: number; to: number }> = [];
  let recorder: MediaRecorder | null = null;
  let startedAt = 0;
  let paused = false;
  let over = false;
  const endOnce = () => {
    if (!over) onEnded();
    over = true;
  };

  const keep = (stream: MediaStream) => {
    tracks.push(...stream.getTracks());
    if (abort.signal.aborted) close();
    return stream;
  };
  const close = () => {
    for (const track of tracks) track.stop();
  };

  const open = async () => {
    const voice = withVoice
      ? chooseRecordingMicrophone()
          .then((microphone) => requestMicrophone(microphone, abort.signal))
          .then(keep)
          .catch(() => null)
      : null;
    const [picture, sound] = await Promise.all([
      navigator.mediaDevices.getUserMedia({ video: screenOnly(source) }).then(keep),
      voice,
    ]);
    abort.signal.throwIfAborted();
    const stream = new MediaStream([...picture.getTracks(), ...(sound?.getTracks() ?? [])]);
    const mimeType = FORMATS.find((format) => MediaRecorder.isTypeSupported(format));
    recorder = new MediaRecorder(stream, {
      ...(mimeType ? { mimeType } : {}),
      videoBitsPerSecond: BITS_PER_SECOND,
    });
    let bytes = 0;
    recorder.addEventListener("dataavailable", ({ data }) => {
      chunks.push(data);
      bytes += data.size;
      if (bytes > FULL_BYTES) endOnce();
    });
    picture.getVideoTracks()[0]?.addEventListener("ended", endOnce, { once: true });
    recorder.start(1_000);
    startedAt = Date.now();
    if (paused) pause(true);
    onRecording();
  };
  const opened = open();
  // Reported by `finish`, which is what waits for it.
  opened.catch(() => undefined);

  const pause = (now: boolean) => {
    paused = now;
    if (recorder?.state === "recording" && now) {
      recorder.pause();
      pauses.push({ from: Date.now(), to: Infinity });
    } else if (recorder?.state === "paused" && !now) {
      recorder.resume();
      pauses.at(-1)!.to = Date.now();
    }
  };

  return {
    pause,
    cancel: () => {
      over = true;
      abort.abort();
      if (recorder && recorder.state !== "inactive") recorder.stop();
      close();
    },
    finish: async () => {
      over = true;
      try {
        await opened;
        const made = recorder!;
        if (made.state !== "inactive") {
          const stopped = new Promise((resolve) =>
            made.addEventListener("stop", resolve, { once: true }),
          );
          made.stop();
          await stopped;
        }
        return {
          movie: new Blob(chunks, { type: "video/mp4" }),
          inMovie: (time) =>
            pauses.reduce(
              (left, { from, to }) => left - Math.max(0, Math.min(time, to) - from),
              time - startedAt,
            ),
        };
      } finally {
        close();
      }
    },
  };
}
