import type { O8Mood } from "@oper8/client-runtime/state/o8-mood";

/** What the agents change about a moving ground. Each number glides to its next value. */
export interface GroundTone {
  /** How far its colours stand out from the page: 1 is the ground by itself. */
  readonly depth: number;
  /** How high the tide stands, from 0 to 1. */
  readonly tide: number;
  /** How fast it drifts: 1 is the ground by itself. */
  readonly pace: number;
  /** The warm corner, from 0 to 1. */
  readonly warm: number;
}

export interface MoodSource {
  readonly get: () => O8Mood | null;
  readonly subscribe: (listener: () => void) => () => void;
}

/** The ground by itself, with the agents left out of it. */
const PLAIN: GroundTone = { depth: 1, tide: 0.5, pace: 1, warm: 0 };

/** Never deeper than the ground by itself, so text on it reads as well as it always has. */
export function toneOf(mood: O8Mood | null): GroundTone {
  if (!mood) return PLAIN;
  // The first agent is felt the most, and each one after it a little less.
  const busy = mood.working === 0 ? 0 : 1 - 0.55 * 0.7 ** (mood.working - 1);
  return {
    depth: 0.72 + 0.28 * busy,
    tide: busy,
    pace: 0.2 + 0.8 * busy,
    warm: mood.needsYou ? 1 : 0,
  };
}

const GLIDE_MS = 1_000;
const CLOSE_ENOUGH = 0.004;
const KEYS = ["depth", "tide", "pace", "warm"] as const;

/** Eases in and out of every change, and into a new one from wherever the last had got to. */
export function makeGlide(start: GroundTone) {
  let target = start;
  let lead = start;
  let now = start;
  const follow = (from: GroundTone, to: GroundTone, share: number): GroundTone => ({
    depth: from.depth + (to.depth - from.depth) * share,
    tide: from.tide + (to.tide - from.tide) * share,
    pace: from.pace + (to.pace - from.pace) * share,
    warm: from.warm + (to.warm - from.warm) * share,
  });
  return {
    get now() {
      return now;
    },
    get settled() {
      return now === target;
    },
    to(next: GroundTone) {
      if (KEYS.some((key) => next[key] !== target[key])) target = next;
    },
    step(ms: number) {
      const share = 1 - Math.exp(-ms / GLIDE_MS);
      lead = follow(lead, target, share);
      now = follow(now, lead, share);
      if (KEYS.every((key) => Math.abs(now[key] - target[key]) < CLOSE_ENOUGH)) {
        now = lead = target;
      }
    },
  };
}
