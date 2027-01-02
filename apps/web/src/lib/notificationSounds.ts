import type { NotificationSound } from "@oper8/contracts/settings";
import { msg, type Msg } from "gt-react";

import bowlCompletionUrl from "../assets/turn-sound-bowl-completion.mp3";
import bowlInputUrl from "../assets/turn-sound-bowl-input.mp3";
import classicCompletionUrl from "../assets/notification-completion.mp3";
import classicInputUrl from "../assets/notification-input.mp3";
import dropCompletionUrl from "../assets/turn-sound-drop-completion.mp3";
import dropInputUrl from "../assets/turn-sound-drop-input.mp3";
import glassCompletionUrl from "../assets/turn-sound-glass-completion.mp3";
import glassInputUrl from "../assets/turn-sound-glass-input.mp3";
import harpCompletionUrl from "../assets/turn-sound-harp-completion.mp3";
import harpInputUrl from "../assets/turn-sound-harp-input.mp3";
import kalimbaCompletionUrl from "../assets/turn-sound-kalimba-completion.mp3";
import kalimbaInputUrl from "../assets/turn-sound-kalimba-input.mp3";
import marimbaCompletionUrl from "../assets/turn-sound-marimba-completion.mp3";
import marimbaInputUrl from "../assets/turn-sound-marimba-input.mp3";
import pianoCompletionUrl from "../assets/turn-sound-piano-completion.mp3";
import pianoInputUrl from "../assets/turn-sound-piano-input.mp3";
import woodCompletionUrl from "../assets/turn-sound-wood-completion.mp3";
import woodInputUrl from "../assets/turn-sound-wood-input.mp3";

/** What each sound is called, and its pair: one for a finished turn, one for a thread that waits on you. */
export const NOTIFICATION_SOUNDS = {
  marimba: {
    label: msg("Marimba"),
    completion: marimbaCompletionUrl,
    input: marimbaInputUrl,
  },
  kalimba: {
    label: msg("Kalimba"),
    completion: kalimbaCompletionUrl,
    input: kalimbaInputUrl,
  },
  piano: {
    label: msg("Piano"),
    completion: pianoCompletionUrl,
    input: pianoInputUrl,
  },
  harp: { label: msg("Harp"), completion: harpCompletionUrl, input: harpInputUrl },
  glass: {
    label: msg({ context: "name of a sound, a struck glass" })`Glass`,
    completion: glassCompletionUrl,
    input: glassInputUrl,
  },
  bowl: {
    label: msg({ context: "name of a sound, a singing bowl" })`Bowl`,
    completion: bowlCompletionUrl,
    input: bowlInputUrl,
  },
  wood: {
    label: msg({ context: "name of a sound, a knock on wood" })`Wood`,
    completion: woodCompletionUrl,
    input: woodInputUrl,
  },
  drop: {
    label: msg({ context: "name of a sound, a water drop" })`Drop`,
    completion: dropCompletionUrl,
    input: dropInputUrl,
  },
  classic: {
    label: msg({ context: "name of a sound, the one the app had before" })`Classic`,
    completion: classicCompletionUrl,
    input: classicInputUrl,
  },
} satisfies Record<
  NotificationSound,
  { readonly label: string | Msg; readonly completion: string; readonly input: string }
>;

/** Plays the pair the way a day goes: a turn finishes, then a thread asks. */
let preview: HTMLAudioElement | undefined;
export function previewNotificationSound(sound: NotificationSound): void {
  preview?.pause();
  const { completion, input } = NOTIFICATION_SOUNDS[sound];
  const first = new Audio(completion);
  preview = first;
  first.addEventListener("ended", () => {
    if (preview !== first) return;
    preview = new Audio(input);
    void preview.play().catch(() => undefined);
  });
  void first.play().catch(() => undefined);
}
