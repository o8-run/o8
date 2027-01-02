import type { O8VoiceKeyEvent } from "@oper8/contracts/o8VoiceKeys";

/** Let go sooner than this, it was a tap. */
const TAP_MOST_MS = 220;
const DOUBLE_WITHIN_MS = 480;
/** Another key this soon makes it a shortcut; later it is a slip of somebody who is talking. */
const SHORTCUT_WITHIN_MS = 700;
/** A release macOS never reported must not leave the microphone open. */
const HELD_MOST_MS = 5 * 60_000;

export interface KeyLook {
  readonly held: boolean;
  /** Changes whenever any other key is pressed. */
  readonly others: number;
  /** Control, Command, Shift or the other Option is down too. */
  readonly inChord: boolean;
  readonly at: number;
}

/** Tells a key held to talk from a tap, a double tap and a shortcut, one look at a time. */
export function createKeyGestures(
  emit: (step: O8VoiceKeyEvent["step"]) => void,
  tapMostMs = TAP_MOST_MS,
) {
  let state: "up" | "down" | "held" | "spent" = "up";
  let since = 0;
  let others = 0;
  let tappedAt = Number.NEGATIVE_INFINITY;

  return (look: KeyLook) => {
    const lasted = look.at - since;
    const isShortcut = look.inChord || look.others !== others;
    if (state === "up") {
      others = look.others;
      if (!look.held) return;
      since = look.at;
      const isDouble = look.at - tappedAt <= DOUBLE_WITHIN_MS;
      tappedAt = Number.NEGATIVE_INFINITY;
      state = isDouble || look.inChord ? "spent" : "down";
      if (!look.inChord) emit(isDouble ? "double" : "down");
    } else if (state === "spent") {
      if (!look.held) state = "up";
    } else if (isShortcut && lasted < SHORTCUT_WITHIN_MS) {
      state = look.held ? "spent" : "up";
      emit("dropped");
    } else if (state === "down") {
      if (!look.held) {
        state = "up";
        tappedAt = look.at;
        emit("tap");
      } else if (lasted >= tapMostMs) {
        state = "held";
        emit("held");
      }
    } else if (!look.held || lasted >= HELD_MOST_MS) {
      state = look.held ? "spent" : "up";
      emit("up");
    }
  };
}
