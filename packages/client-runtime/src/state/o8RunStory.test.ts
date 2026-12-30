import { expect, it } from "vite-plus/test";

import { changePicture } from "./o8RunStory.ts";

const drawn = (additions: number, deletions: number) => {
  const picture = changePicture({ additions, deletions });
  return ["added", "removed", null].map(
    (mark) => picture.filter((square) => square === mark).length,
  );
};

it("draws a bigger change with more squares, and shows both colours however lopsided", () => {
  expect(drawn(1, 0)).toEqual([2, 0, 25]);
  expect(drawn(1, 1)).toEqual([1, 2, 24]);
  expect(drawn(142, 38)).toEqual([12, 3, 12]);
  expect(drawn(2_000, 1)).toEqual([21, 1, 5]);
  expect(drawn(0, 400)).toEqual([0, 17, 10]);
  expect(drawn(90_000, 40_000)).toEqual([19, 8, 0]);
});
