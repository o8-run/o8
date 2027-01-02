import type { O8DrawTalkMark } from "@oper8/contracts/o8DrawTalk";

export const SAMPLE_RATE = 16_000;
const FRAME = SAMPLE_RATE / 50;
const FRAME_MS = 20;

/** A shorter gap is a breath inside a sentence. */
const PAUSE_MS = 260;
/** Words begun this shortly before the pen comes down already belong to that mark. */
const LEAD_IN_MS = 1_500;
/** How far from the pen a cut may fall when somebody talks on without a pause. */
const REACH_MS = 500;
const NEVER_SPEECH = 0.004;

interface Run {
  readonly from: number;
  readonly to: number;
}

function loudness(samples: Float32Array): ReadonlyArray<number> {
  const frames: Array<number> = [];
  for (let start = 0; start + FRAME <= samples.length; start += FRAME) {
    let sum = 0;
    for (let index = start; index < start + FRAME; index += 1) sum += samples[index]! ** 2;
    frames.push(Math.sqrt(sum / FRAME));
  }
  return frames;
}

/** Stretches of talking, in ms from the start of the sound, judged against the room's own noise. */
function speechRuns(frames: ReadonlyArray<number>): ReadonlyArray<Run> {
  const sorted = frames.toSorted((a, b) => a - b);
  const room = sorted[Math.floor(sorted.length * 0.15)] ?? 0;
  const voice = sorted[Math.floor(sorted.length * 0.95)] ?? 0;
  const loud = Math.max(NEVER_SPEECH, room + (voice - room) * 0.12);
  const runs: Array<Run> = [];
  frames.forEach((level, index) => {
    if (level < loud) return;
    const from = index * FRAME_MS;
    const last = runs.at(-1);
    if (last && from - last.to < PAUSE_MS) runs[runs.length - 1] = { ...last, to: from + FRAME_MS };
    else runs.push({ from, to: from + FRAME_MS });
  });
  return runs;
}

function quietest(frames: ReadonlyArray<number>, from: number, to: number): number {
  let best = Math.max(0, Math.round(from / FRAME_MS));
  for (let index = best; index < Math.min(frames.length, to / FRAME_MS); index += 1)
    if (frames[index]! < frames[best]!) best = index;
  return best * FRAME_MS + FRAME_MS / 2;
}

/**
 * Where the words for one mark stop and those for the next begin. People draw, say what is wrong,
 * then move on, so what is said between two marks belongs to the first of them, except for words
 * already under way when the pen comes down on the second.
 */
function cutBetween(
  frames: ReadonlyArray<number>,
  runs: ReadonlyArray<Run>,
  previousCut: number,
  previousEnd: number,
  nextStart: number,
): number {
  const across = runs.find((run) => run.from < nextStart && run.to > nextStart);
  if (!across) return Math.max(previousCut, nextStart);
  const wordless = !runs.some((run) => run.to <= across.from && run.from >= previousCut);
  const nearerTheFirst = across.from - previousEnd < nextStart - across.from;
  if (nextStart - across.from <= LEAD_IN_MS && !(wordless && nearerTheFirst))
    return Math.max(previousCut, across.from - PAUSE_MS / 2);
  if (across.to - nextStart <= REACH_MS * 2) return across.to + PAUSE_MS / 2;
  return Math.max(previousCut, quietest(frames, nextStart - REACH_MS, nextStart + REACH_MS));
}

/**
 * The sound that goes with each mark, null where nothing was said. Words before the first mark go
 * with the first, words after the last with the last.
 */
export function soundPerMark(
  samples: Float32Array<ArrayBuffer>,
  /** When the first sample was heard, on the clock of the marks. */
  startedAt: number,
  marks: ReadonlyArray<Pick<O8DrawTalkMark, "startedAt" | "endedAt">>,
): ReadonlyArray<Float32Array<ArrayBuffer> | null> {
  const frames = loudness(samples);
  const runs = speechRuns(frames);
  const total = (samples.length / SAMPLE_RATE) * 1_000;
  const cuts = [0];
  for (let index = 1; index < marks.length; index += 1)
    cuts.push(
      cutBetween(
        frames,
        runs,
        cuts.at(-1)!,
        marks[index - 1]!.endedAt - startedAt,
        marks[index]!.startedAt - startedAt,
      ),
    );
  cuts.push(total);
  return cuts.slice(0, -1).map((from, index) => {
    const to = cuts[index + 1]!;
    if (!runs.some((run) => run.from < to && run.to > from)) return null;
    return samples.slice((from / 1_000) * SAMPLE_RATE, (to / 1_000) * SAMPLE_RATE);
  });
}

/** A stop this long is where one thing said ends and the next begins. */
const NEW_THOUGHT_MS = 700;
/** Shorter pieces are harder to write down right. */
const SHORTEST_PIECE_MS = 3_000;

export interface Moment extends Pick<O8DrawTalkMark, "startedAt" | "endedAt"> {
  /** The mark drawn then, or null when something was only said. */
  readonly number: number | null;
}

/** The marks, and the times between them at which the person starts saying something new. */
export function momentsOf(
  samples: Float32Array,
  startedAt: number,
  marks: ReadonlyArray<O8DrawTalkMark>,
): ReadonlyArray<Moment> {
  const runs = speechRuns(loudness(samples));
  const moments: Array<Moment> = marks.map(({ number, startedAt: from, endedAt }) => ({
    number,
    startedAt: from,
    endedAt,
  }));
  runs.forEach(({ from }, index) => {
    const before = runs[index - 1];
    if (before && from - before.to < NEW_THOUGHT_MS) return;
    const at = startedAt + from;
    if (moments.some((moment) => Math.abs(moment.startedAt - at) < SHORTEST_PIECE_MS)) return;
    moments.push({ number: null, startedAt: at, endedAt: at });
  });
  return moments.toSorted((a, b) => a.startedAt - b.startedAt);
}

const clockTime = (ms: number) => {
  const seconds = Math.max(0, Math.floor(ms / 1_000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};

/** What was said and drawn at which second of the movie, so the agent knows where to look. */
export function movieMessage(
  moments: ReadonlyArray<Moment>,
  words: ReadonlyArray<string>,
  /** Milliseconds into the movie, for a time on the clock of the marks. */
  inMovie: (time: number) => number,
  copy: { readonly intro: string; readonly mark: (number: number) => string },
): string {
  const lines = moments.flatMap(({ number, startedAt }, index) => {
    const said = words[index]?.trim() ?? "";
    if (number === null && !said) return [];
    const what = [number === null ? "" : copy.mark(number), said].filter(Boolean).join(" ");
    return [`${clockTime(inMovie(startedAt))} ${what}`];
  });
  return lines.length > 0 ? `${copy.intro}\n\n${lines.join("\n")}` : copy.intro;
}

/** The message as the agent reads it: the numbers are the ones drawn in the pictures. */
export function drawTalkMessage(
  marks: ReadonlyArray<Pick<O8DrawTalkMark, "number" | "picture">>,
  words: ReadonlyArray<string>,
  copy: {
    readonly intro: string;
    readonly picture: (number: number) => string;
    readonly wordless: string;
  },
): string {
  const said = words.map((text) => text.trim());
  if (marks.length === 0) return said.join(" ").trim();
  if (!said.some(Boolean)) return copy.intro;
  const several = marks.some(({ picture }) => picture !== marks[0]!.picture);
  const lines = [copy.intro];
  marks.forEach((mark, index) => {
    if (several && mark.picture !== marks[index - 1]?.picture)
      lines.push("", copy.picture(mark.picture + 1));
    else if (index === 0) lines.push("");
    lines.push(`${mark.number}: ${said[index] || copy.wordless}`);
  });
  return lines.join("\n");
}
