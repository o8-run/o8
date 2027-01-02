import type { O8VoiceKeyEvent } from "@oper8/contracts/o8VoiceKeys";
import { create } from "zustand";

import { isNoHearing, playTalkNow, type PressRecording } from "./pressRecording";

/** A double tap that ended a dictation must not start the next one. */
const NOT_AGAIN_MS = 1_000;
const NOTICE_MS = 5_000;

export type DictationNotice = "nothing-heard" | "no-microphone" | "no-words" | "copied";

/** What the pill shows while Fn writes for the person. */
export const useDictation = create<{
  readonly phase:
    | { readonly kind: "off" }
    | {
        readonly kind: "recording";
        readonly handsFree: boolean;
        readonly level: () => number;
        readonly finish: () => void;
        readonly cancel: () => void;
      }
    | { readonly kind: "writing" }
    | { readonly kind: "notice"; readonly notice: DictationNotice };
}>(() => ({ phase: { kind: "off" } }));

/** Fn: held, what they say is written where the keyboard is; twice, it listens until the next press. */
export function createDictateKey(options: {
  readonly record: () => PressRecording;
  /** Tidies the words and writes them. False when they are only on the clipboard. */
  readonly write: (words: string, recording: PressRecording) => Promise<boolean>;
  readonly onListening: (listening: boolean) => void;
  /** A press became a dictation, so its words will need tidying. */
  readonly onDictating: (recording: PressRecording) => void;
}) {
  let press: PressRecording | null = null;
  let isListening = false;
  let endedAt = Number.NEGATIVE_INFINITY;
  let hide: ReturnType<typeof setTimeout> | undefined;
  let written: Promise<unknown> = Promise.resolve();

  type Phase = ReturnType<typeof useDictation.getState>["phase"];
  const show = (phase: Phase) => {
    clearTimeout(hide);
    useDictation.setState({ phase });
    if (phase.kind === "notice") hide = setTimeout(() => show({ kind: "off" }), NOTICE_MS);
  };
  const tell = (notice: DictationNotice) => show({ kind: "notice", notice });

  const listen = (mine: PressRecording, handsFree: boolean) => {
    isListening = true;
    options.onListening(true);
    options.onDictating(mine);
    show({
      kind: "recording",
      handsFree,
      level: mine.level,
      finish: () => void finish(),
      cancel: forget,
    });
    mine.started.then(
      () => {
        if (press === mine) playTalkNow();
      },
      (error: unknown) => {
        if (press === mine) stopListening();
        tell(isNoHearing(error) ? "no-words" : "no-microphone");
      },
    );
  };
  const stopListening = () => {
    press = null;
    if (isListening) options.onListening(false);
    isListening = false;
  };
  const forget = () => {
    press?.cancel();
    if (isListening) show({ kind: "off" });
    stopListening();
  };
  const finish = async () => {
    const mine = press;
    if (!mine) return;
    stopListening();
    const writing: Phase = { kind: "writing" };
    show(writing);
    const earlier = written;
    const outcome = (async (): Promise<DictationNotice | null> => {
      const words = await mine.words().catch(() => null);
      // Said first, written first.
      await earlier;
      if (words === null) return "no-words";
      if (words === "") return "nothing-heard";
      const isWritten = await options.write(words, mine).catch(() => null);
      return isWritten ? null : isWritten === null ? "no-words" : "copied";
    })();
    written = outcome;
    const notice = await outcome;
    // A newer dictation, or why this one could not listen, is already shown.
    if (useDictation.getState().phase !== writing) return;
    if (notice) tell(notice);
    else show({ kind: "off" });
  };

  return {
    isListening: () => isListening,
    /** Makes room for Symon; words still being written are written all the same. */
    hide: () => show({ kind: "off" }),
    onKey: (step: O8VoiceKeyEvent["step"]) => {
      switch (step) {
        case "down":
          if (isListening) {
            endedAt = performance.now();
            void finish();
            return;
          }
          press?.cancel();
          press = options.record();
          return;
        case "double":
          if (performance.now() - endedAt < NOT_AGAIN_MS) return;
          press?.cancel();
          press = options.record();
          listen(press, true);
          return;
        case "held":
          if (press) listen(press, false);
          return;
        case "up":
          if (isListening) void finish();
          return;
        case "tap":
        case "dropped":
          forget();
      }
    },
    close: () => {
      forget();
      show({ kind: "off" });
    },
  };
}
