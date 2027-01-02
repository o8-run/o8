/**
 * Where the parts of the code map lie. Areas stand in rows, the ones that use the others above
 * what they use, and inside one its parts fill it, larger with more code.
 */
import type {
  O8CodeMapArea,
  O8CodeMapArrangement,
  O8CodeMapLink,
  O8CodeMapPart,
  O8CodeMapPlace,
} from "@oper8/contracts/o8CodeMap";

export interface MapBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface MapPart {
  readonly part: O8CodeMapPart;
  readonly box: MapBox;
}

export interface MapArea {
  readonly area: O8CodeMapArea;
  /** The slab under its parts, and its name below that. */
  readonly box: MapBox;
  readonly parts: ReadonlyArray<MapPart>;
}

export interface MapShift {
  readonly x: number;
  readonly y: number;
}

export interface MapLayout {
  readonly areas: ReadonlyArray<MapArea>;
  /** Blocks the person put on open ground. */
  readonly loose: ReadonlyArray<MapPart>;
  readonly box: MapBox;
}

/** The strip under an area's slab where its name stands. It is part of the area's box. */
export const AREA_LABEL = 30;

const NO_MAP: MapLayout = { areas: [], loose: [], box: { x: 0, y: 0, w: 1, h: 1 } };

/** All in map units, which are screen pixels at full size. */
const PLATE = { pad: 20, label: AREA_LABEL };
const GAP = 14;
const BETWEEN = { x: 34, y: 48 };
const LEAST = { w: 122, h: 60 };
const PER_PART = 21_000;
const LEAST_MAP = 620_000;

/** Ten times the code is not ten times the block, or the small parts could not be read. */
const weigh = (lines: number) => Math.max(lines, 60) ** 0.52;

const sum = (numbers: ReadonlyArray<number>) => numbers.reduce((total, one) => total + one, 0);

/** Fills a box with one box per weight, as near to square as they go. Weights come largest first. */
export function fillBox(weights: ReadonlyArray<number>, box: MapBox): ReadonlyArray<MapBox> {
  const boxes: Array<MapBox> = [];
  let left = box;
  let at = 0;
  let rest = sum(weights);
  while (at < weights.length) {
    // Blocks hold words, so they are laid out as if the box were lower than it is.
    const wide = left.w > left.h * 1.6;
    const side = wide ? left.h : left.w;
    const length = wide ? left.w : left.h;
    const worst = (count: number) => {
      const row = weights.slice(at, at + count);
      const total = sum(row);
      const thick = (total / rest) * length;
      return Math.max(
        ...row.map((weight) => {
          const long = (weight / total) * side;
          const shape = wide ? thick / long : long / thick;
          return Math.max(shape / 1.9, 1.9 / shape);
        }),
      );
    };
    let count = 1;
    while (at + count < weights.length && worst(count + 1) <= worst(count)) count++;
    const row = weights.slice(at, at + count);
    const total = sum(row);
    const thick = at + count === weights.length ? length : (total / rest) * length;
    let along = 0;
    for (const weight of row) {
      const long = (weight / total) * side;
      boxes.push(
        wide
          ? { x: left.x, y: left.y + along, w: thick, h: long }
          : { x: left.x + along, y: left.y, w: long, h: thick },
      );
      along += long;
    }
    left = wide
      ? { ...left, x: left.x + thick, w: left.w - thick }
      : { ...left, y: left.y + thick, h: left.h - thick };
    rest -= total;
    at += count;
  }
  return boxes;
}

const shrink = ({ x, y, w, h }: MapBox, by: number): MapBox => ({
  x: x + by,
  y: y + by,
  w: w - 2 * by,
  h: h - 2 * by,
});

const areaByPart = (areas: ReadonlyArray<O8CodeMapArea>): ReadonlyMap<string, string> =>
  new Map(areas.flatMap(({ path, parts }) => parts.map((part) => [part.path, path])));

/** What uses the rest comes first: people see it, and it stands on what comes after it. */
function inOrder(
  areas: ReadonlyArray<O8CodeMapArea>,
  links: ReadonlyArray<O8CodeMapLink>,
): ReadonlyArray<O8CodeMapArea> {
  const areaOf = areaByPart(areas);
  const lead = new Map<string | undefined, number>();
  for (const { from, to, files } of links) {
    const [a, b] = [areaOf.get(from), areaOf.get(to)];
    if (a === b) continue;
    lead.set(a, (lead.get(a) ?? 0) + files);
    lead.set(b, (lead.get(b) ?? 0) - files);
  }
  const rank = (area: O8CodeMapArea) =>
    area.kind === "rest" ? -Infinity : (lead.get(area.path) ?? 0);
  return [...areas].sort((a, b) => rank(b) - rank(a) || 0);
}

/**
 * Puts the parts with the most lines to other areas at the edge those lines leave from, by
 * swapping the ones that stand on top of each other.
 */
function towardEdge(
  parts: ReadonlyArray<MapPart>,
  pull: (path: string) => number,
  edge: "top" | "bottom",
): ReadonlyArray<MapPart> {
  const stacks = Map.groupBy(parts, ({ box }) => `${Math.round(box.x)}:${Math.round(box.w)}`);
  return [...stacks.values()].flatMap((stack) => {
    let y = Math.min(...stack.map(({ box }) => box.y));
    const bottom = Math.max(...stack.map(({ box }) => box.y + box.h));
    const filled = sum(stack.map(({ box }) => box.h)) + GAP * (stack.length - 1);
    // Something else stands between them.
    if (Math.abs(bottom - y - filled) > 1) return stack;
    const sign = edge === "top" ? -1 : 1;
    return [...stack]
      .sort((a, b) => sign * (pull(a.part.path) - pull(b.part.path)))
      .map(({ part, box }) => {
        const moved = { part, box: { ...box, y } };
        y += box.h + GAP;
        return moved;
      });
  });
}

/** Every way to cut a list into rows, and there are never more than a few areas. */
function rowsOf<A>(items: ReadonlyArray<A>): ReadonlyArray<ReadonlyArray<ReadonlyArray<A>>> {
  const [first, ...rest] = items;
  if (first === undefined) return [[]];
  return rowsOf(rest).flatMap((rows) => {
    const [top, ...others] = rows;
    return top === undefined
      ? [[[first]]]
      : [
          [[first], ...rows],
          [[first, ...top], ...others],
        ];
  });
}

export function arrangeMap(
  areas: ReadonlyArray<O8CodeMapArea>,
  links: ReadonlyArray<O8CodeMapLink>,
  /** Width over height of what it is shown in. */
  aspect: number,
): MapLayout {
  if (areas.length === 0) return NO_MAP;
  const weights = areas.map(({ parts }) => sum(parts.map(({ lines }) => weigh(lines))));
  const count = sum(areas.map(({ parts }) => parts.length));
  const size = Math.max(LEAST_MAP, count * PER_PART);
  const width = Math.sqrt(size * aspect);
  const height = width / aspect;
  // A small part still gets room for its name.
  const floor = (LEAST.w + GAP) * (LEAST.h + GAP);
  const unit = (size * 0.8) / sum(weights);
  const rooms = new Map(
    areas.map((area) => [
      area.path,
      area.parts.map(({ lines }) => Math.max(floor, weigh(lines) * unit)),
    ]),
  );
  const roomFor = (area: O8CodeMapArea) => sum(rooms.get(area.path) ?? []);

  const ordered = inOrder(areas, links);
  const total = sum(ordered.map(roomFor));
  const place = (rows: ReadonlyArray<ReadonlyArray<O8CodeMapArea>>) => {
    const free = height - BETWEEN.y * (rows.length - 1);
    let y = 0;
    return rows.flatMap((row) => {
      const room = sum(row.map(roomFor));
      const h = (room / total) * free;
      const across = width - BETWEEN.x * (row.length - 1);
      let x = 0;
      const boxes = row.map((area) => {
        const box = { x, y, w: (roomFor(area) / room) * across, h };
        x += box.w + BETWEEN.x;
        return { area, box };
      });
      y += h + BETWEEN.y;
      return boxes;
    });
  };
  const strain = (rows: ReadonlyArray<ReadonlyArray<O8CodeMapArea>>) =>
    sum(
      place(rows).map(({ area, box }) => Math.abs(Math.log(box.w / box.h / 1.7)) * roomFor(area)),
    );
  const [best = []] = [...rowsOf(ordered)].sort((a, b) => strain(a) - strain(b));

  const pulls = new Map<string, number>();
  const areaOf = areaByPart(areas);
  for (const { from, to, files } of links)
    if (areaOf.get(from) !== areaOf.get(to))
      for (const path of [from, to]) pulls.set(path, (pulls.get(path) ?? 0) + files);

  const placed = place(best).map(({ area, box }): MapArea => {
    const inside = {
      x: box.x + PLATE.pad - GAP / 2,
      y: box.y + PLATE.pad - GAP / 2,
      w: box.w - 2 * PLATE.pad + GAP,
      h: box.h - PLATE.label - 2 * PLATE.pad + GAP,
    };
    const room = rooms.get(area.path) ?? [];
    const top = box.y === 0;
    // Side by side, every part of the top row reaches the edge its lines leave from.
    const beside = room.map((one) => (one / sum(room)) * inside.w);
    const boxes =
      top && best.length > 1 && beside.length < 8 && Math.min(...beside) > LEAST.w
        ? beside.map((w, at) => ({ ...inside, x: inside.x + sum(beside.slice(0, at)), w }))
        : fillBox(room, inside);
    const parts = area.parts.map((part, at) => ({
      part,
      box: shrink(boxes[at] ?? inside, GAP / 2),
    }));
    return {
      area,
      box,
      parts: towardEdge(parts, (path) => pulls.get(path) ?? 0, top ? "bottom" : "top"),
    };
  });
  return { areas: placed, loose: [], box: { x: 0, y: 0, w: width, h: height } };
}

const boundsOf = (boxes: ReadonlyArray<MapBox>): MapBox => {
  const x = Math.min(...boxes.map((box) => box.x));
  const y = Math.min(...boxes.map((box) => box.y));
  return {
    x,
    y,
    w: Math.max(...boxes.map((box) => box.x + box.w)) - x,
    h: Math.max(...boxes.map((box) => box.y + box.h)) - y,
  };
};

const plateOf = (boxes: ReadonlyArray<MapBox>): MapBox => {
  const { x, y, w, h } = boundsOf(boxes);
  return {
    x: x - PLATE.pad,
    y: y - PLATE.pad,
    w: w + 2 * PLATE.pad,
    h: h + 2 * PLATE.pad + PLATE.label,
  };
};

const plateUnder = (parts: ReadonlyArray<MapPart>) => plateOf(parts.map(({ box }) => box));

const touching = (a: MapBox, b: MapBox, apart: number) =>
  a.x < b.x + b.w + apart &&
  b.x < a.x + a.w + apart &&
  a.y < b.y + b.h + apart &&
  b.y < a.y + a.h + apart;

/**
 * The nearest place to where it was put that covers nothing. A block takes its area's plate with
 * it, so when it has company the plate under all of them has to be free as well.
 */
function freePlace(
  wanted: MapBox,
  taken: ReadonlyArray<MapBox>,
  company: ReadonlyArray<MapPart> = [],
  around: ReadonlyArray<MapBox> = [],
): MapBox {
  // Half a unit of give, or a block put back where it was would count as touching.
  const free = (box: MapBox) => taken.every((other) => !touching(box, other, GAP - 0.5));
  const plateFree = (box: MapBox) => {
    if (around.length === 0) return true;
    const plate = plateOf([box, ...company.map((one) => one.box)]);
    return around.every((other) => !touching(plate, other, 0));
  };
  if (free(wanted) && plateFree(wanted)) return wanted;
  const { pad, label } = PLATE;
  const xs = [
    wanted.x,
    ...taken.flatMap(({ x, w }) => [x, x - wanted.w - GAP, x + w + GAP]),
    ...around.flatMap(({ x, w }) => [x - wanted.w - pad, x + w + pad]),
  ];
  const ys = [
    wanted.y,
    ...taken.flatMap(({ y, h }) => [y, y - wanted.h - GAP, y + h + GAP]),
    ...around.flatMap(({ y, h }) => [y - wanted.h - pad - label, y + h + pad]),
  ];
  let best: MapBox | null = null;
  let least = Infinity;
  for (const x of xs)
    for (const y of ys) {
      const far = Math.hypot(x - wanted.x, y - wanted.y);
      if (far >= least) continue;
      const box = { ...wanted, x, y };
      if (!free(box) || !plateFree(box)) continue;
      least = far;
      best = box;
    }
  // Hemmed in on every side, its plate has to reach over a neighbour's.
  return best ?? (around.length > 0 ? freePlace(wanted, taken) : wanted);
}

export type MapPlaces = Readonly<Record<string, O8CodeMapPlace>>;

/**
 * The map as the person laid it out. A part that is new since then keeps the size the map gives
 * it and takes the nearest free place in its area; everything else stays exactly where it was.
 */
export function applyPlaces(automatic: MapLayout, places: MapPlaces): MapLayout {
  if (Object.keys(places).length === 0) return automatic;
  const known = new Set(automatic.areas.map(({ area }) => area.path));
  const homes = new Map<string | null, Array<MapPart>>();
  const put = (home: string | null, part: MapPart) => {
    const parts = homes.get(home);
    if (parts) parts.push(part);
    else homes.set(home, [part]);
  };
  const fresh: Array<readonly [home: string, part: MapPart]> = [];
  for (const { area, parts } of automatic.areas)
    for (const { part, box } of parts) {
      const saved = places[part.path];
      if (!saved) {
        fresh.push([area.path, { part, box }]);
        continue;
      }
      const home = saved.area === null || known.has(saved.area) ? saved.area : area.path;
      put(home, { part, box: { x: saved.x, y: saved.y, w: saved.w, h: saved.h } });
    }
  const taken = [...homes.values()].flat().map(({ box }) => box);
  for (const [home, { part, box }] of fresh) {
    const own = homes.get(home);
    const around = own ? boundsOf(own.map((one) => one.box)) : box;
    const others = [...homes].flatMap(([path, parts]) =>
      path === home ? [] : path === null ? parts.map((one) => one.box) : [plateUnder(parts)],
    );
    const wanted = own ? { ...box, x: around.x, y: around.y + around.h + GAP } : box;
    const spot = freePlace(wanted, [...taken, ...others], own, others);
    put(home, { part, box: spot });
    taken.push(spot);
  }
  const areas = automatic.areas.flatMap(({ area }): ReadonlyArray<MapArea> => {
    const parts = homes.get(area.path);
    return parts ? [{ area, parts, box: plateUnder(parts) }] : [];
  });
  const loose = homes.get(null) ?? [];
  const all = [...areas, ...loose].map(({ box }) => box);
  return { areas, loose, box: all.length === 0 ? automatic.box : boundsOf(all) };
}

/** Every block where it is now, to be saved once the person has moved one. */
export const placesOf = ({ areas, loose }: MapLayout): Record<string, O8CodeMapPlace> =>
  Object.fromEntries([
    ...areas.flatMap(({ area, parts }) =>
      parts.map(({ part, box }) => [part.path, { ...box, area: area.path }] as const),
    ),
    ...loose.map(({ part, box }) => [part.path, { ...box, area: null }] as const),
  ]);

const middleIn = (box: MapBox, plate: MapBox) => {
  const [x, y] = [box.x + box.w / 2, box.y + box.h / 2];
  return x > plate.x && x < plate.x + plate.w && y > plate.y && y < plate.y + plate.h;
};

/** Dropped on an area a block joins it, and on open ground it stands by itself. */
export function movePart(layout: MapLayout, path: string, by: MapShift): MapPlaces {
  const places = placesOf(layout);
  const place = places[path];
  if (!place) return places;
  const wanted = { x: place.x + by.x, y: place.y + by.y, w: place.w, h: place.h };
  const home = layout.areas.find(({ box }) => middleIn(wanted, box))?.area.path ?? null;
  const taken = [
    ...layout.areas.flatMap(({ area, box, parts }) =>
      area.path === home
        ? parts.filter(({ part }) => part.path !== path).map((one) => one.box)
        : [box],
    ),
    ...layout.loose.filter(({ part }) => part.path !== path).map(({ box }) => box),
  ];
  // The plate it leaves shrinks behind it, so only the blocks still on it are in the way.
  const left = layout.areas.find(({ area }) => area.path === place.area);
  const others = left?.parts.filter(({ part }) => part.path !== path) ?? [];
  const blocking =
    left && left.area.path !== home
      ? [
          ...taken.filter((box) => box !== left.box),
          ...(others.length === 0 ? [] : [plateUnder(others)]),
        ]
      : taken;
  const company =
    layout.areas
      .find(({ area }) => area.path === home)
      ?.parts.filter(({ part }) => part.path !== path) ?? [];
  const own = new Set(company.map(({ box }) => box));
  const around = home === null ? [] : blocking.filter((box) => !own.has(box));
  return { ...places, [path]: { ...freePlace(wanted, blocking, company, around), area: home } };
}

/** An area moves with everything on it. */
export function moveArea(layout: MapLayout, path: string, by: MapShift): MapPlaces {
  const places = placesOf(layout);
  const moved = layout.areas.find(({ area }) => area.path === path);
  if (!moved) return places;
  const { box } = moved;
  const spot = freePlace({ ...box, x: box.x + by.x, y: box.y + by.y }, [
    ...layout.areas.filter((one) => one !== moved).map((one) => one.box),
    ...layout.loose.map((one) => one.box),
  ]);
  const shift = { x: spot.x - box.x, y: spot.y - box.y };
  for (const { part } of moved.parts) {
    const place = places[part.path];
    if (place) places[part.path] = { ...place, x: place.x + shift.x, y: place.y + shift.y };
  }
  return places;
}

export type MapDirection = "left" | "right" | "up" | "down";

/** The block an arrow key goes to: the nearest one that way, straight ahead before aside. */
export function partToward(
  boxes: ReadonlyMap<string, MapBox>,
  from: string,
  direction: MapDirection,
): string | null {
  const own = boxes.get(from);
  if (!own) return null;
  const level = direction === "left" || direction === "right";
  const sign = direction === "left" || direction === "up" ? -1 : 1;
  const along = (box: MapBox) => (level ? box.x + box.w / 2 : box.y + box.h / 2);
  const aside = (box: MapBox) => (level ? box.y : box.x);
  const wide = (box: MapBox) => (level ? box.h : box.w);
  let best: string | null = null;
  let least = Infinity;
  for (const [path, box] of boxes) {
    const ahead = sign * (along(box) - along(own));
    if (path === from || ahead <= 1) continue;
    const off = Math.max(
      0,
      aside(box) - (aside(own) + wide(own)),
      aside(own) - (aside(box) + wide(box)),
    );
    // Two that share an edge line up better than one a little nearer but off to the side.
    const far = ahead + off * 4 + Math.abs(aside(box) - aside(own)) * 0.1;
    if (far >= least) continue;
    least = far;
    best = path;
  }
  return best;
}

/** Where a link leaves one box and enters another, along the map's own two directions. */
export interface MapLine {
  readonly from: string;
  readonly to: string;
  readonly files: number;
  readonly path: string;
  /** Whether it is worth drawing while nothing is picked: long enough, and over no other part. */
  readonly clear: boolean;
}

const LEAST_LINE = 20;
type Point = readonly [x: number, y: number];

const BEND = 14;

/** Straight from point to point, with every corner rounded. */
function bent(points: readonly [Point, Point, Point, Point]): string {
  const toward = ([x, y]: Point, [toX, toY]: Point): Point => {
    const long = Math.hypot(toX - x, toY - y);
    const by = long === 0 ? 0 : Math.min(BEND, long / 2) / long;
    return [x + (toX - x) * by, y + (toY - y) * by];
  };
  const [start, first, second, end] = points;
  return [
    `M${start.join()}`,
    `L${toward(first, start).join()}`,
    `Q${first.join()} ${toward(first, second).join()}`,
    `L${toward(second, first).join()}`,
    `Q${second.join()} ${toward(second, end).join()}`,
    `L${end.join()}`,
  ].join("");
}

/** Whether a line that runs along one of the two directions passes over a box. */
const crosses = ([ax, ay]: Point, [bx, by]: Point, { x, y, w, h }: MapBox) =>
  Math.max(ax, bx) > x &&
  Math.min(ax, bx) < x + w &&
  Math.max(ay, by) > y &&
  Math.min(ay, by) < y + h;

/** Lines leave and arrive spread along an edge, in the order of where they go, so few cross. */
export function drawLines(
  boxes: ReadonlyMap<string, MapBox>,
  links: ReadonlyArray<O8CodeMapLink>,
): ReadonlyArray<MapLine> {
  const known = links.flatMap((link) => {
    const from = boxes.get(link.from);
    const to = boxes.get(link.to);
    return from && to
      ? [{ link, from, to, upright: from.y + from.h < to.y || to.y + to.h < from.y }]
      : [];
  });
  const ends = new Map<string, Array<{ readonly at: number; readonly key: string }>>();
  const side = (path: string, other: MapBox, own: MapBox, upright: boolean) =>
    `${path}|${upright ? (other.y > own.y ? "bottom" : "top") : other.x > own.x ? "right" : "left"}`;
  for (const { link, from, to, upright } of known)
    for (const [path, own, other] of [
      [link.from, from, to],
      [link.to, to, from],
    ] as const) {
      const key = side(path, other, own, upright);
      const list = ends.get(key) ?? [];
      ends.set(key, list);
      list.push({
        at: upright ? other.x + other.w / 2 : other.y + other.h / 2,
        key: `${link.from}>${link.to}`,
      });
    }
  for (const list of ends.values()) list.sort((a, b) => a.at - b.at);
  const shareOf = (place: string, key: string) => {
    const list = ends.get(place) ?? [];
    return (list.findIndex((end) => end.key === key) + 1) / (list.length + 1);
  };
  const port = (place: string, own: MapBox, key: string): Point => {
    // Near the middle of the edge, where a line reads as this part's own.
    const along = 0.5 + (shareOf(place, key) - 0.5) * 0.7;
    if (place.endsWith("bottom")) return [own.x + own.w * along, own.y + own.h];
    if (place.endsWith("top")) return [own.x + own.w * along, own.y];
    if (place.endsWith("right")) return [own.x + own.w, own.y + own.h * along];
    return [own.x, own.y + own.h * along];
  };
  return known.map(({ link, from, to, upright }) => {
    const key = `${link.from}>${link.to}`;
    const place = side(link.from, to, from, upright);
    const start = port(place, from, key);
    const end = port(side(link.to, from, to, upright), to, key);
    const [dx, dy] = [end[0] - start[0], end[1] - start[1]];
    // Lines from one part turn one after the other, so they run beside each other and not on top.
    const share = shareOf(place, key);
    const outer = (upright ? dx : dy) > 0 ? 1 - share : share;
    const turn = 0.25 + 0.5 * outer;
    const points = [
      start,
      upright ? [start[0], start[1] + dy * turn] : [start[0] + dx * turn, start[1]],
      upright ? [end[0], start[1] + dy * turn] : [start[0] + dx * turn, end[1]],
      end,
    ] as const satisfies readonly [Point, Point, Point, Point];
    const [first, second, third, last] = points;
    const blocked = () =>
      [...boxes].some(
        ([path, box]) =>
          path !== link.from &&
          path !== link.to &&
          (crosses(first, second, box) || crosses(second, third, box) || crosses(third, last, box)),
      );
    return {
      ...link,
      path: bent(points),
      clear: Math.abs(upright ? dy : dx) >= LEAST_LINE && !blocked(),
    };
  });
}

/** The parts under the names the person gave them, without the ones they tucked away. */
export function shownAreas(
  areas: ReadonlyArray<O8CodeMapArea>,
  { names, tucked }: Pick<O8CodeMapArrangement, "names" | "tucked">,
): ReadonlyArray<O8CodeMapArea> {
  const away = new Set(tucked.map(({ path }) => path));
  const named = <A extends { readonly path: string; readonly name: string }>(one: A): A => ({
    ...one,
    name: names[one.path] ?? one.name,
  });
  return areas.flatMap((area) => {
    const parts = area.parts
      .filter(({ path }) => !away.has(path))
      .map((part) => ({ ...named(part), inside: part.inside.map(named) }));
    return parts.length === 0 ? [] : [{ ...named(area), parts }];
  });
}

/** Whether a path lies in a folder, a family of folders (`…-*`), or the whole project (""). */
export const liesIn = (path: string, folder: string): boolean =>
  folder === "" || path.startsWith(folder.endsWith("-*") ? folder.slice(0, -1) : `${folder}/`);

/** The block a path lies in: its own, or the closest folder or family around it. */
export function partAround(areas: ReadonlyArray<O8CodeMapArea>, path: string): string | null {
  let best: string | null = null;
  for (const { parts } of areas)
    for (const part of parts)
      if (
        (part.path === path || liesIn(path, part.path)) &&
        (best === null || part.path.length > best.length)
      )
        best = part.path;
  return best;
}
