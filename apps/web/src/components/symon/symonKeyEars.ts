import type { SymonCallEars } from "@oper8/client-runtime/voice-input";

import type { PressRecording } from "../o8VoiceKeys/pressRecording";

/**
 * The microphone of a call held with a key. Each press records by itself, also before the call is
 * open or while he answers, and what was not read yet is read together.
 */
export function createSymonKeyEars() {
  let presses: PressRecording[] = [];
  let turn: Parameters<SymonCallEars["start"]>[0] | null = null;
  let isReading = false;
  const ears: SymonCallEars = {
    start: (handlers) => {
      turn = handlers;
      isReading = false;
    },
    finish: () => {
      const mine = turn;
      const said = presses;
      presses = [];
      isReading = true;
      void Promise.all(said.map((press) => press.words())).then(
        (texts) => {
          if (!mine || mine !== turn) return;
          isReading = false;
          mine.onHeard(texts.filter(Boolean).join(" "));
        },
        () => {
          if (!mine || mine !== turn) return;
          isReading = false;
          mine.onFail("no-words");
        },
      );
    },
    cancel: () => {
      turn = null;
      isReading = false;
      for (const press of presses) press.cancel();
      presses = [];
    },
    level: () => presses.at(-1)?.level() ?? 0,
  };
  return {
    ears,
    /** Something they said is not read yet. */
    isOwed: () => isReading || presses.length > 0,
    hold: (press: PressRecording) => {
      presses.push(press);
    },
    /** Nothing was meant by the last press. */
    drop: (press: PressRecording) => {
      press.cancel();
      presses = presses.filter((other) => other !== press);
    },
  };
}
