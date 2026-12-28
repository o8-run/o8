// Tuned on 46 recorded people with a fan, music, one other voice and a crowd behind them, 6 to 22 dB
// quieter, and checked on 40 recordings it was not tuned on.

/** As the realtime voice waits: a breath mid-sentence does not end the turn. */
const SILENCE_MS = 1100;
const SPEECH_MS = 200;
const SENTENCE_MOST_MS = 60_000;
const LEAST_LEVEL = 0.1;
const OVER_AVERAGE = 1.7;
/** Even fast talking dips to the room's own loudness within this long. */
const HUM_WINDOW_MS = 1600;
const OVER_HUM = 1.3;
/** Quieter than this part of the person's own voice is somebody or something else. */
const OF_THEIR_VOICE = 0.5;
/** Voices behind them have peaks over any bar, but over this many ticks they stay well under. */
const RECENT_TICKS = 35;
const OF_THEIR_RECENT = 0.65;

/**
 * Tells when a sentence starts and ends from loudness alone. The bar follows the room two ways:
 * its average while nobody talks, and the hum that is there even while somebody does. Without the
 * second, a fan already over the bar counts as talking and the sentence never ends. A television
 * passes both, so a sentence also ends once the last seconds are far quieter than its loudest ones.
 */
export function createSpeechGate() {
  let average = 0.04;
  let hum = 0;
  let quietest = 1;
  let windowMs = 0;
  let voice = 0;
  let loudMs = 0;
  let quietMs = 0;
  let sentenceMs = 0;
  let speaking = false;
  let recent: number[] = [];
  let loudest = 0;
  const reset = () => {
    voice = loudMs = quietMs = sentenceMs = loudest = 0;
    speaking = false;
    recent = [];
  };
  return {
    reset,
    /** Somebody is known to be talking already. */
    begin: () => {
      reset();
      speaking = true;
    },
    feed: (level: number, elapsedMs: number): "waiting" | "speaking" | "ended" => {
      quietest = Math.min(quietest, level);
      windowMs += elapsedMs;
      if (windowMs >= HUM_WINDOW_MS) {
        hum = quietest;
        quietest = 1;
        windowMs = 0;
      }
      const overAverage = Math.max(LEAST_LEVEL, average * OVER_AVERAGE);
      if (level <= overAverage) average += (level - average) * 0.05;
      voice = Math.max(level, voice * 0.995);
      const loud =
        level > Math.max(overAverage, hum * OVER_HUM, speaking ? voice * OF_THEIR_VOICE : 0);
      if (!speaking) {
        loudMs = loud ? loudMs + elapsedMs : 0;
        if (loudMs < SPEECH_MS) return "waiting";
        speaking = true;
      }
      sentenceMs += elapsedMs;
      quietMs = loud ? 0 : quietMs + elapsedMs;
      recent = [...recent, level].slice(-RECENT_TICKS);
      if (recent.length === RECENT_TICKS) {
        const lately = recent.reduce((sum, one) => sum + one, 0) / RECENT_TICKS;
        loudest = Math.max(lately, loudest * 0.998);
        if (lately < loudest * OF_THEIR_RECENT) return "ended";
      }
      return quietMs >= SILENCE_MS || sentenceMs >= SENTENCE_MOST_MS ? "ended" : "speaking";
    },
  };
}
