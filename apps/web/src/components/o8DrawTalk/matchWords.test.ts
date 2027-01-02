import { describe, expect, it } from "vite-plus/test";

import { drawTalkMessage, momentsOf, movieMessage, SAMPLE_RATE, soundPerMark } from "./matchWords";

const START = 1_000_000;

/** Sound where each stretch of talking has a loudness of its own, so a cut shows whose words it holds. */
function talking(seconds: number, stretches: ReadonlyArray<readonly [number, number, number]>) {
  const samples = new Float32Array(seconds * SAMPLE_RATE);
  for (let index = 0; index < samples.length; index += 1)
    samples[index] = 0.001 * (index % 2 === 0 ? 1 : -1);
  for (const [from, to, loud] of stretches)
    for (let index = from * SAMPLE_RATE; index < to * SAMPLE_RATE; index += 1)
      samples[Math.floor(index)] = loud * (Math.floor(index) % 2 === 0 ? 1 : -1);
  return samples;
}

const mark = (from: number, to: number) => ({
  startedAt: START + from * 1_000,
  endedAt: START + to * 1_000,
});

const heard = (sounds: ReturnType<typeof soundPerMark>) =>
  sounds.map((sound) =>
    sound === null
      ? null
      : [...new Set(Array.from(sound, (value) => Math.round(Math.abs(value) * 10)))]
          .filter((loud) => loud > 0)
          .toSorted((a, b) => a - b),
  );

describe("soundPerMark", () => {
  it.each([
    {
      what: "words after a mark stay with it, however long the wait before them",
      talk: [
        [3, 5, 0.3],
        [6.2, 7, 0.5],
      ],
      marks: [mark(0.5, 1), mark(5.5, 6)],
      want: [[3], [5]],
    },
    {
      what: "a breath inside a sentence does not hand its end to the next mark",
      talk: [
        [1, 2, 0.3],
        [2.6, 3.4, 0.4],
        [5, 6, 0.5],
      ],
      marks: [mark(0.5, 1), mark(4, 4.5)],
      want: [[3, 4], [5]],
    },
    {
      what: "words begun just before the pen comes down belong to the new mark",
      talk: [
        [1, 2, 0.3],
        [3.4, 5, 0.5],
      ],
      marks: [mark(0.5, 1), mark(4, 4.5)],
      want: [[3], [5]],
    },
    {
      what: "a sentence that runs on over the next mark ends with the mark it began at",
      talk: [
        [1, 4.4, 0.3],
        [5.2, 6, 0.5],
      ],
      marks: [mark(0.5, 1), mark(4, 5)],
      want: [[3], [5]],
    },
    {
      what: "words before the first mark go with it, and a silent mark has none",
      talk: [[0.2, 1, 0.3]],
      marks: [mark(2, 2.5), mark(5, 5.5)],
      want: [[3], null],
    },
  ] as const)("$what", ({ talk, marks, want }) => {
    expect(heard(soundPerMark(talking(8, talk), START, marks))).toEqual(want);
  });
});

describe("movieMessage", () => {
  it("gives a new thought its own time, and leaves a breath and a mark's words where they are", () => {
    const samples = talking(20, [
      [1, 3, 0.3],
      [3.4, 5, 0.3],
      [9, 10, 0.4],
      [15.5, 17, 0.5],
    ]);
    const marks = [{ number: 1, picture: 0, ...mark(15, 15.4) }];
    const moments = momentsOf(samples, START, marks);
    const paused = 6_000;
    expect(
      movieMessage(
        moments,
        ["It jumps.", "", "This line."],
        (time) => time - START - (time - START > 12_000 ? paused : 0),
        { intro: "Recorded.", mark: (number) => `(mark ${number})` },
      ),
    ).toBe("Recorded.\n\n0:01 It jumps.\n0:09 (mark 1) This line.");
  });
});

describe("drawTalkMessage", () => {
  const copy = {
    intro: "Drawn.",
    picture: (number: number) => `Picture ${number}`,
    wordless: "(nothing said)",
  };

  it("keeps the numbers in the pictures and says which picture each is in", () => {
    const marks = [
      { number: 1, picture: 0 },
      { number: 2, picture: 0 },
      { number: 3, picture: 1 },
    ];
    expect(drawTalkMessage(marks, ["This gap is too big. ", "", "Move this up."], copy)).toBe(
      "Drawn.\n\nPicture 1\n1: This gap is too big.\n2: (nothing said)\n\nPicture 2\n3: Move this up.",
    );
    expect(drawTalkMessage(marks, [], copy)).toBe("Drawn.");
  });
});
