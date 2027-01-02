// Talking over Symon on the free call. The loudness bar while he speaks follows OpenAI Codex's
// early voice mode (github.com/openai/codex), and giving a false alarm its sentence back
// follows LiveKit Agents (github.com/livekit/agents). Both are Apache-2.0; the code is oper8's own.

// Tuned on real speech mixed at echo from headphone to full-speaker levels: no setting here let
// him interrupt himself, at the price of missing people on a loud speaker.
const RECENT_TICKS = 6;
const LOUD_TICKS = 5;
/** Little of him comes back in headphones, so a short "stop" is enough. */
const LITTLE_ECHO = 0.2;
const LOUD_TICKS_LITTLE_ECHO = 3;
/** His voice reaches the microphone a little after the player reports it. */
const VOICE_TICKS = 5;
const OVER_ECHO = 1.5;
const LEAST_LEVEL = 0.1;

/**
 * Tells when somebody talks over him. It learns how loudly his voice comes back into the
 * microphone, near nothing in headphones, and wants a voice clearly above that for a moment.
 */
export function createTalkOverGate() {
  // Starts by expecting a loud speaker, so his first words cannot interrupt him.
  let echo = 1;
  let floor = 0.04;
  let voices: ReadonlyArray<number> = [];
  let loud: ReadonlyArray<boolean> = [];
  const reset = () => {
    voices = [];
    loud = [];
  };
  return {
    reset,
    /** It was not a person after all, so the bar goes up. */
    falseAlarm: () => {
      echo = Math.min(2, echo * 1.25 + 0.05);
      reset();
    },
    feed: (microphone: number, voice: number): boolean => {
      voices = [...voices, voice].slice(-VOICE_TICKS);
      const his = Math.max(...voices);
      const isLoud =
        microphone > Math.max(LEAST_LEVEL, floor * 2.2, floor + echo * his * OVER_ECHO);
      loud = [...loud, isLoud].slice(-RECENT_TICKS);
      if (!isLoud && his > 0.2) {
        const heard = Math.max(0, microphone - floor) / his;
        echo += (heard - echo) * (heard > echo ? 0.3 : 0.03);
      } else if (!isLoud && his < 0.05) floor += (microphone - floor) * 0.05;
      return (
        loud.filter(Boolean).length >= (echo < LITTLE_ECHO ? LOUD_TICKS_LITTLE_ECHO : LOUD_TICKS)
      );
    },
  };
}

const BACKCHANNEL = new Set(
  "mm mmm hm hmm mhm mmhmm uh huh uhhuh um ah oh yeah yep yes ok okay right sure".split(" "),
);
const wordsOf = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, "")
    .split(/\s+/)
    .filter(Boolean);

/** Whether what was heard over him is a reason to stop: not a nod, and not his own voice. */
export function isTalkingOver(heard: string, saying: string, nearlyDone: boolean): boolean {
  const words = wordsOf(heard);
  if (words.length === 0) return false;
  // At the end of his sentence a "yes" is the answer to it.
  if (!nearlyDone && words.every((word) => BACKCHANNEL.has(word))) return false;
  return words.length < 3 || !` ${wordsOf(saying).join(" ")} `.includes(` ${words.join(" ")} `);
}
