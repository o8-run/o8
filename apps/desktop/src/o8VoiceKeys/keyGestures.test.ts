import { describe, expect, it } from "vite-plus/test";

import { createKeyGestures } from "./keyGestures.ts";

/** Looks every 40 ms, as the app does. Each step is held or not, for how long, and what else is pressed. */
function play(
  ...steps: ReadonlyArray<
    readonly [held: boolean, ms: number, more?: { readonly key?: true; readonly inChord?: true }]
  >
) {
  const said: Array<string> = [];
  const look = createKeyGestures((step) => said.push(step));
  let at = 0;
  let others = 0;
  for (const [held, ms, more] of [[false, 40] as const, ...steps]) {
    if (more?.key) others += 1;
    for (let passed = 0; passed < ms; passed += 40)
      look({ held, others, inChord: more?.inChord ?? false, at: (at += 40) });
  }
  return said;
}

describe("keyGestures", () => {
  it.each([
    ["a hold talks", play([true, 1_000], [false, 40]), ["down", "held", "up"]],
    ["a tap", play([true, 80], [false, 600]), ["down", "tap"]],
    [
      "a double tap, whose second press may be held",
      play([true, 80], [false, 120], [true, 900], [false, 40]),
      ["down", "tap", "double"],
    ],
    [
      "two slow taps",
      play([true, 80], [false, 800], [true, 80], [false, 40]),
      ["down", "tap", "down", "tap"],
    ],
    [
      "a letter typed with it",
      play([true, 80], [true, 400, { key: true }], [false, 40], [true, 80], [false, 40]),
      ["down", "dropped", "down", "tap"],
    ],
    [
      "a slip of the hand while talking",
      play([true, 1_000], [true, 400, { key: true }], [false, 40]),
      ["down", "held", "up"],
    ],
    ["part of a chord", play([true, 1_000, { inChord: true }], [true, 200], [false, 40]), []],
    ["a release that never came", play([true, 6 * 60_000]), ["down", "held", "up"]],
  ])("%s", (_name, said, wanted) => {
    expect(said).toEqual(wanted);
  });
});
