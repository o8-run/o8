import type { O8CodeMapArea, O8CodeMapPart } from "@oper8/contracts/o8CodeMap";
import { expect, it } from "vite-plus/test";

import {
  type MapBox,
  type MapLayout,
  applyPlaces,
  arrangeMap,
  movePart,
  placesOf,
} from "./o8CodeMapLayout.ts";

const part = (path: string, lines: number): O8CodeMapPart => ({
  path,
  name: path,
  kind: "folder",
  lines,
  files: 1,
  inside: [],
});
const area = (path: string, ...sizes: ReadonlyArray<number>): O8CodeMapArea => ({
  path,
  name: path,
  kind: "folder",
  parts: sizes.map((lines, at) => part(`${path}/${at}`, lines)),
});
const AREAS = [area("apps", 90_000, 40_000, 900), area("packages", 30_000, 8_000, 300, 20, 5)];

const overlaps = (a: MapBox, b: MapBox) =>
  a.x < b.x + b.w - 0.01 &&
  b.x < a.x + a.w - 0.01 &&
  a.y < b.y + b.h - 0.01 &&
  b.y < a.y + a.h - 0.01;
/** The blocks and plates that lie on something they have no business on. */
function collisions({ areas, loose }: MapLayout) {
  const blocks = [...areas.flatMap(({ parts }) => parts), ...loose];
  const grounds = [...areas, ...loose].map(({ box }) => box);
  const pairs = (boxes: ReadonlyArray<MapBox>) =>
    boxes.flatMap((one, at) => boxes.slice(at + 1).filter((other) => overlaps(one, other)));
  return [...pairs(blocks.map(({ box }) => box)), ...pairs(grounds)];
}

it("keeps every block where the person left it when code is added", () => {
  const before = arrangeMap(AREAS, [], 1.4);
  const places = movePart(before, "apps/2", { x: 0, y: -600 });
  const [apps, packages] = AREAS;
  const grown = [
    { ...apps!, parts: [part("apps/new", 200_000), ...apps!.parts] },
    { ...packages!, parts: packages!.parts.slice(1) },
    area("tools", 5_000),
  ];
  const after = applyPlaces(arrangeMap(grown, [], 1.4), places);

  const now = placesOf(after);
  for (const path of ["apps/0", "apps/1", "apps/2", "packages/1", "packages/4"])
    expect(now[path]).toEqual(places[path]);
  expect(now["apps/new"]?.area).toBe("apps");
  expect(now["tools/0"]).toBeDefined();
  expect(collisions(after)).toEqual([]);
});

it("lets a block leave its area, join another, and never lie on a neighbour", () => {
  const automatic = arrangeMap(AREAS, [], 1.4);
  const boxOf = (path: string) => placesOf(automatic)[path]!;
  const [from, onto] = [boxOf("apps/2"), boxOf("packages/0")];

  const joined = movePart(automatic, "apps/2", { x: onto.x - from.x, y: onto.y - from.y });
  expect(joined["apps/2"]?.area).toBe("packages");
  expect(collisions(applyPlaces(automatic, joined))).toEqual([]);

  const alone = movePart(automatic, "apps/2", { x: 0, y: -2_000 });
  expect(alone["apps/2"]?.area).toBeNull();
  expect(applyPlaces(automatic, alone).loose.map((one) => one.part.path)).toEqual(["apps/2"]);
  expect(collisions(applyPlaces(automatic, alone))).toEqual([]);
});
