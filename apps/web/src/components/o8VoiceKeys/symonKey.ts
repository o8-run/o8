import type { SymonCallEars, SymonCallState } from "@oper8/client-runtime/voice-input";
import type { O8VoiceKeyEvent } from "@oper8/contracts/o8VoiceKeys";

import {
  endSymonCall,
  interruptSymon,
  isOnSymonCall,
  isTalkingByKey,
  muteSymonCall,
  useSymonCall,
} from "../symon/symonCall";
import { createSymonKeyEars } from "../symon/symonKeyEars";
import { isNoHearing, playTalkNow, type PressRecording } from "./pressRecording";

const NOTHING_SAID_MS = 1_500;
const REST_MS = 12_000;
const QUESTION_REST_MS = 60_000;

/** How long he stays after the last word; null while there is something to wait for. */
function restMs(call: SymonCallState): number | null {
  if (call.phase !== "live" || !call.muted || call.localPhase !== "listening") return null;
  if (call.speaking || call.asking || call.working) return null;
  if (call.question) return QUESTION_REST_MS;
  return call.turns.length === 0 && call.hiccup === null ? NOTHING_SAID_MS : REST_MS;
}

/** Right Option: held, they talk to Symon and he answers when it is let go; twice, it calls him. */
export function createSymonKey(options: {
  readonly record: () => PressRecording;
  /** Opens a call: with the voice from Settings, or with these ears while the key is held. */
  readonly call: (byKey?: { readonly ears: SymonCallEars | null }) => void;
  readonly onHeld: (held: boolean) => void;
}) {
  const { ears, hold, drop, isOwed } = createSymonKeyEars();
  let press: PressRecording | null = null;
  let held = false;
  let rest: ReturnType<typeof setTimeout> | undefined;

  const restLater = () => {
    clearTimeout(rest);
    const { state, byKey } = useSymonCall.getState();
    const ms = byKey && state && !press ? restMs(state) : null;
    if (ms !== null) rest = setTimeout(endSymonCall, ms);
  };
  const stopWatching = useSymonCall.subscribe((now, before) => {
    const hasEnded = now.state?.phase === "ended" && before.state?.phase !== "ended";
    // What he did not hear yet is not for the next call.
    if (hasEnded && now.byKey && now.callId === before.callId) ears.cancel();
    restLater();
  });

  const letGo = () => {
    press = null;
    if (held) options.onHeld(false);
    held = false;
    restLater();
  };
  const forget = () => {
    if (press) drop(press);
    const wasHeld = held;
    letGo();
    if (!wasHeld || !isTalkingByKey()) return;
    if (useSymonCall.getState().state?.turns.length === 0 && !isOwed()) endSymonCall();
    else muteSymonCall(true);
  };

  return {
    isHeld: () => held,
    onKey: (step: O8VoiceKeyEvent["step"]) => {
      if (step === "double") {
        if (isOnSymonCall()) endSymonCall();
        else options.call();
        return;
      }
      if (isOnSymonCall()) {
        if (press) forget();
        else if (step === "tap" || step === "held") interruptSymon();
        return;
      }
      switch (step) {
        case "down":
          if (press) drop(press);
          press = options.record();
          hold(press);
          clearTimeout(rest);
          interruptSymon();
          return;
        case "held": {
          const mine = press;
          if (!mine) return;
          held = true;
          options.onHeld(true);
          interruptSymon();
          if (isTalkingByKey()) muteSymonCall(false);
          else options.call({ ears });
          if (!isTalkingByKey()) return forget();
          mine.started.then(
            () => {
              if (press === mine) playTalkNow();
            },
            (error: unknown) => {
              if (!isNoHearing(error)) endSymonCall("microphone");
              if (press === mine) forget();
              if (isNoHearing(error)) options.call({ ears: null });
            },
          );
          return;
        }
        case "up":
          if (!held) return;
          void press?.words();
          letGo();
          muteSymonCall(true);
          return;
        case "tap":
        case "dropped":
          forget();
      }
    },
    close: () => {
      stopWatching();
      clearTimeout(rest);
      if (press) drop(press);
      press = null;
      if (held) options.onHeld(false);
      held = false;
      if (isTalkingByKey()) endSymonCall();
    },
  };
}
