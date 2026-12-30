import type { Rect } from "./splitLayout";

/**
 * The open canvas: an endless space where every pane is a card of its own place and size. Boxes are
 * in canvas pixels; the view says which part of the canvas is on screen, and how large.
 */
export interface View {
  /** Where the canvas's own zero point is on screen. */
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
}
export type Boxes = Readonly<Record<string, Rect>>;
export interface Point {
  readonly x: number;
  readonly y: number;
}
export interface Size {
  readonly width: number;
  readonly height: number;
}

export const HOME_VIEW: View = { x: 0, y: 0, zoom: 1 };
const GAP = 16;
const FAN = { rows: 3, gap: 88 };
const ZOOM_MIN = 0.25;
const ZOOM_MAX = 1.5;
const SNAP_PX = 7;
/** How much of the canvas's nearest card always stays on screen, so nobody ends up lost. */
const KEEP_PX = 80;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const right = (box: Rect) => box.x + box.w;
const bottom = (box: Rect) => box.y + box.h;

export const toCanvas = (view: View, point: Point): Point => ({
  x: (point.x - view.x) / view.zoom,
  y: (point.y - view.y) / view.zoom,
});

export const toScreen = (view: View, box: Rect): Rect => ({
  x: Math.round(view.x + box.x * view.zoom),
  y: Math.round(view.y + box.y * view.zoom),
  w: box.w * view.zoom,
  h: box.h * view.zoom,
});

export const visibleArea = (view: View, area: Size): Rect => ({
  ...toCanvas(view, { x: 0, y: 0 }),
  w: area.width / view.zoom,
  h: area.height / view.zoom,
});

/** Zooms so that what is under `at`, a point on screen, stays under it. */
export function zoomTo(view: View, zoom: number, at: Point): View {
  const next = clamp(zoom, ZOOM_MIN, ZOOM_MAX);
  const under = toCanvas(view, at);
  return { x: at.x - under.x * next, y: at.y - under.y * next, zoom: next };
}

export function boundsOf(boxes: ReadonlyArray<Rect>): Rect | null {
  if (boxes.length === 0) return null;
  const x = Math.min(...boxes.map((box) => box.x));
  const y = Math.min(...boxes.map((box) => box.y));
  return {
    x,
    y,
    w: Math.max(...boxes.map(right)) - x,
    h: Math.max(...boxes.map(bottom)) - y,
  };
}

/** The view that shows every box, never larger than its real size. */
export function fitView(boxes: ReadonlyArray<Rect>, area: Size): View {
  const bounds = boundsOf(boxes);
  if (!bounds || area.width <= 0 || area.height <= 0) return HOME_VIEW;
  const margin = 32;
  const zoom = clamp(
    Math.min((area.width - 2 * margin) / bounds.w, (area.height - 2 * margin) / bounds.h),
    ZOOM_MIN,
    1,
  );
  return {
    x: (area.width - bounds.w * zoom) / 2 - bounds.x * zoom,
    y: (area.height - bounds.h * zoom) / 2 - bounds.y * zoom,
    zoom,
  };
}

/** Moves the view, short of losing every card. */
export function panView(view: View, by: Point, boxes: ReadonlyArray<Rect>, area: Size): View {
  const bounds = boundsOf(boxes);
  const x = view.x + by.x;
  const y = view.y + by.y;
  if (!bounds) return { ...view, x, y };
  return {
    zoom: view.zoom,
    x: clamp(
      x,
      KEEP_PX - right(bounds) * view.zoom,
      Math.max(area.width - KEEP_PX - bounds.x * view.zoom, KEEP_PX - right(bounds) * view.zoom),
    ),
    y: clamp(
      y,
      KEEP_PX - bottom(bounds) * view.zoom,
      Math.max(area.height - KEEP_PX - bounds.y * view.zoom, KEEP_PX - bottom(bounds) * view.zoom),
    ),
  };
}

/** The front card whose middle a held one is over, if there is one. */
export function boxUnder(
  held: Rect,
  others: ReadonlyArray<readonly [string, Rect]>,
): string | undefined {
  const x = held.x + held.w / 2;
  const y = held.y + held.h / 2;
  return others.findLast(
    ([, box]) =>
      Math.abs(x - box.x - box.w / 2) < box.w / 4 && Math.abs(y - box.y - box.h / 2) < box.h / 4,
  )?.[0];
}

/** The same middle and area in another shape. */
export function withAspect(box: Rect, aspect: number): Rect {
  const w = Math.sqrt(box.w * box.h * aspect);
  const h = w / aspect;
  return { x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h };
}

/** Places for cards of one size to the right of another, in columns with room for a line between. */
export function fanOut(
  from: Rect,
  count: number,
  { width: w, height: h }: Size,
  taken: ReadonlyArray<Rect>,
): ReadonlyArray<Rect> {
  const places: Rect[] = [];
  const rows = Math.min(count, FAN.rows);
  const top = from.y + from.h / 2 - (rows * h + (rows - 1) * GAP) / 2;
  for (let index = 0; places.length < count; index += 1) {
    const place = {
      x: right(from) + FAN.gap + Math.floor(index / rows) * (w + FAN.gap),
      y: top + (index % rows) * (h + GAP),
      w,
      h,
    };
    if (taken.every((other) => overlapOf(place, other, 0) === 0)) places.push(place);
  }
  return places;
}

/** A curve from the side of one card to the side of another that faces it, and where it ends. */
export function linkPath(from: Rect, to: Rect): { readonly path: string; readonly end: Point } {
  const across = {
    x: to.x + to.w / 2 - from.x - from.w / 2,
    y: to.y + to.h / 2 - from.y - from.h / 2,
  };
  const gapX = Math.max(to.x - right(from), from.x - right(to));
  const gapY = Math.max(to.y - bottom(from), from.y - bottom(to));
  const sideways = gapX > 0 || gapX >= gapY;
  const anchor = (box: Rect, sign: number): Point =>
    sideways
      ? { x: sign > 0 ? right(box) : box.x, y: box.y + box.h / 2 }
      : { x: box.x + box.w / 2, y: sign > 0 ? bottom(box) : box.y };
  const sign = Math.sign(sideways ? across.x : across.y) || 1;
  const start = anchor(from, sign);
  const end = anchor(to, -sign);
  const bend = sideways ? { x: (end.x - start.x) / 2, y: 0 } : { x: 0, y: (end.y - start.y) / 2 };
  return {
    path: `M${start.x},${start.y} C${start.x + bend.x},${start.y + bend.y} ${end.x - bend.x},${end.y - bend.y} ${end.x},${end.y}`,
    end,
  };
}

/**
 * The view that brings a box on screen, or the same one when it already is. `left` is how much of
 * that side is covered.
 */
export function revealBox(view: View, box: Rect, area: Size, left = 0): View {
  const shown = toScreen(view, box);
  const shift = (start: number, size: number, room: number) => {
    if (start >= 0 && start + size <= room) return 0;
    if (size + 2 * GAP > room) return GAP - start;
    return start < GAP ? GAP - start : room - GAP - size - start;
  };
  const x = shift(shown.x - left, shown.w, area.width - left);
  const y = shift(shown.y, shown.h, area.height);
  return x === 0 && y === 0 ? view : { ...view, x: view.x + x, y: view.y + y };
}

export const touches = (a: Rect, b: Rect): boolean =>
  a.x < right(b) && b.x < right(a) && a.y < bottom(b) && b.y < bottom(a);

export const overlapOf = (a: Rect, b: Rect, pad = 0) =>
  Math.max(0, Math.min(right(a), right(b) + pad) - Math.max(a.x, b.x - pad)) *
  Math.max(0, Math.min(bottom(a), bottom(b) + pad) - Math.max(a.y, b.y - pad));

const isFreeAmong = (taken: ReadonlyArray<Rect>) => (box: Rect) =>
  taken.every((other) => overlapOf(box, other, GAP - 1) === 0);

/** The first of the cheapest. */
const leastOf = (boxes: ReadonlyArray<Rect>, cost: (box: Rect) => number) =>
  boxes.reduce<Rect | null>(
    (best, box) => (best === null || cost(box) < cost(best) ? box : best),
    null,
  );

const spotsAround = ({ width: w, height: h }: Size, boxes: ReadonlyArray<Rect>) =>
  boxes.flatMap((box): ReadonlyArray<Rect> => [
    { x: right(box) + GAP, y: box.y, w, h },
    { x: box.x - GAP - w, y: box.y, w, h },
    { x: box.x, y: bottom(box) + GAP, w, h },
    { x: box.x, y: box.y - GAP - h, w, h },
  ]);

/**
 * Where a new card goes: in line with another card where that is in view, else the free spot in view
 * nearest to `near`, and otherwise next to the card that the view has to move least for. It never
 * covers another one.
 */
export function freePlace(
  size: Size,
  taken: ReadonlyArray<Rect>,
  within: Rect,
  near: Point = { x: within.x + within.w / 2, y: within.y + within.h / 2 },
): Rect {
  const at = (x: number, y: number): Rect => ({ x, y, w: size.width, h: size.height });
  const isFree = isFreeAmong(taken);
  const far = (box: Rect) => Math.hypot(box.x + box.w / 2 - near.x, box.y + box.h / 2 - near.y);
  const outside = (start: number, end: number, low: number, high: number) =>
    Math.max(0, low + GAP - start, end + GAP - high);
  const slide = (box: Rect) =>
    Math.hypot(
      outside(box.x, right(box), within.x, right(within)),
      outside(box.y, bottom(box), within.y, bottom(within)),
    );
  const least = (boxes: ReadonlyArray<Rect>, cost: (box: Rect) => number) =>
    leastOf(boxes.filter(isFree), cost);

  const inView: Array<Rect> = [];
  const lastX = right(within) - GAP - size.width;
  const lastY = bottom(within) - GAP - size.height;
  for (let y = within.y + GAP; y <= lastY; y += 40) {
    for (let x = within.x + GAP; x <= lastX; x += 40) inView.push(at(x, y));
  }
  const beside = spotsAround(size, taken);
  const middle = at(near.x - size.width / 2, near.y - size.height / 2);
  const inLine = beside.filter((box) => slide(box) === 0);
  return least(inLine, far) ?? least([middle, ...inView], far) ?? least(beside, slide) ?? middle;
}

/** The spot next to a box, on the side asked for, moved along until nothing is under it. */
export function placeBeside(
  size: Size,
  beside: Rect,
  side: "left" | "right" | "top" | "bottom",
  taken: ReadonlyArray<Rect>,
): Rect {
  const box = {
    left: { x: beside.x - GAP - size.width, y: beside.y },
    right: { x: right(beside) + GAP, y: beside.y },
    top: { x: beside.x, y: beside.y - GAP - size.height },
    bottom: { x: beside.x, y: bottom(beside) + GAP },
  }[side];
  let next: Rect = { ...box, w: size.width, h: size.height };
  for (let tries = 0; tries <= taken.length; tries += 1) {
    const under = taken.find((other) => overlapOf(next, other, GAP - 1) > 0);
    if (!under) break;
    next =
      side === "right"
        ? { ...next, x: right(under) + GAP }
        : side === "left"
          ? { ...next, x: under.x - GAP - next.w }
          : side === "bottom"
            ? { ...next, y: bottom(under) + GAP }
            : { ...next, y: under.y - GAP - next.h };
  }
  return next;
}

/**
 * Like `placeBeside`, but past a long row of cards is not beside it any more: then the free spot
 * closest to the box, on any side.
 */
export function placeNear(
  size: Size,
  near: Rect,
  side: "left" | "right" | "top" | "bottom",
  taken: ReadonlyArray<Rect>,
): Rect {
  const away = (box: Rect) =>
    Math.hypot(
      Math.max(0, box.x - right(near), near.x - right(box)),
      Math.max(0, box.y - bottom(near), near.y - bottom(box)),
    );
  const asked = placeBeside(size, near, side, taken);
  if (away(asked) <= Math.max(size.width, size.height)) return asked;
  const free = spotsAround(size, [near, ...taken]).filter(isFreeAmong(taken));
  return leastOf(free, away) ?? asked;
}

/** The shift that lines one of `edges` up with one of `lines`, if any is within reach. */
function snapShift(edges: ReadonlyArray<number>, lines: ReadonlyArray<number>, reach: number) {
  let best = 0;
  let least = reach;
  for (const edge of edges) {
    for (const line of lines) {
      const off = Math.abs(line - edge);
      if (off < least) {
        least = off;
        best = line - edge;
      }
    }
  }
  return best;
}

/** Pulls a moved card in line with its neighbours, or to an even gap from them. */
export function snapMove(box: Rect, others: ReadonlyArray<Rect>, zoom: number): Rect {
  const reach = SNAP_PX / zoom;
  const nearX = others.filter((other) => overlapOf({ ...box, x: other.x, w: other.w }, other, 60));
  const nearY = others.filter((other) => overlapOf({ ...box, y: other.y, h: other.h }, other, 60));
  const left = snapShift(
    [box.x],
    others.flatMap((o) => [o.x]).concat(nearX.map((o) => right(o) + GAP)),
    reach,
  );
  const end = snapShift([right(box)], others.map(right).concat(nearX.map((o) => o.x - GAP)), reach);
  const top = snapShift(
    [box.y],
    others.map((o) => o.y).concat(nearY.map((o) => bottom(o) + GAP)),
    reach,
  );
  const base = snapShift(
    [bottom(box)],
    others.map(bottom).concat(nearY.map((o) => o.y - GAP)),
    reach,
  );
  return { ...box, x: box.x + (left || end), y: box.y + (top || base) };
}

/** Which edges a handle moves: -1 the left or top one, 1 the right or bottom one. */
export interface Handle {
  readonly x: -1 | 0 | 1;
  readonly y: -1 | 0 | 1;
}

/** A box after one of its handles moved. With an `aspect` it keeps its shape. */
export function resizeBox(
  box: Rect,
  handle: Handle,
  by: Point,
  least: Size,
  aspect?: number,
): Rect {
  let w = Math.max(least.width, box.w + handle.x * by.x);
  let h = Math.max(least.height, box.h + handle.y * by.y);
  if (aspect !== undefined) {
    // A corner follows whichever way it was pulled further.
    const byWidth = handle.y === 0 || (handle.x !== 0 && w / box.w > h / box.h);
    if (byWidth) h = w / aspect;
    else w = h * aspect;
    if (h < least.height || w < least.width) {
      h = Math.max(least.height, least.width / aspect);
      w = h * aspect;
    }
  }
  return {
    x: handle.x === -1 ? right(box) - w : box.x,
    y: handle.y === -1 ? bottom(box) - h : box.y,
    w,
    h,
  };
}

function packColumns(
  boxes: ReadonlyArray<readonly [string, Rect]>,
  height: number,
): ReadonlyArray<readonly [string, Rect]> {
  let x = 0;
  let y = 0;
  let column = 0;
  return boxes.map(([id, box]) => {
    if (y > 0 && y + box.h > height) {
      x += column + GAP;
      y = 0;
      column = 0;
    }
    const at = { ...box, x, y };
    y += box.h + GAP;
    column = Math.max(column, box.w);
    return [id, at] as const;
  });
}

/**
 * Lines cards up in columns without overlaps: `first` at the top left, the others as they stand
 * from left to right, in as many columns as show them all the largest.
 */
export function packBoxes(
  boxes: ReadonlyArray<readonly [string, Rect]>,
  first: string,
  area: Size,
): Boxes {
  const inOrder = boxes.toSorted(
    ([a, left], [b, other]) =>
      Number(b === first) - Number(a === first) || left.x - other.x || left.y - other.y,
  );
  // Every height a column can have. Of those that show the cards as large, the shortest wins.
  const heights = inOrder.flatMap((_, from) => {
    let sum = -GAP;
    return inOrder.slice(from).map(([, box]) => (sum += box.h + GAP));
  });
  const options = [...new Set(heights)]
    .toSorted((a, b) => a - b)
    .map((height) => {
      const packed = packColumns(inOrder, height);
      return {
        packed,
        zoom: fitView(
          packed.map(([, box]) => box),
          area,
        ).zoom,
      };
    });
  const best = options.reduce<(typeof options)[number] | null>(
    (most, option) => (most && option.zoom <= most.zoom + 0.001 ? most : option),
    null,
  );
  return Object.fromEntries(best?.packed ?? []);
}

/** Widens each card to the widest one in its column, short of those `keeps` says keep their shape. */
export function evenColumns(boxes: Boxes, keeps: (id: string) => boolean): Boxes {
  const widest = (x: number) =>
    Math.max(...Object.values(boxes).flatMap((box) => (box.x === x ? [box.w] : [])));
  return Object.fromEntries(
    Object.entries(boxes).map(([id, box]) => [id, keeps(id) ? box : { ...box, w: widest(box.x) }]),
  );
}

/** What is left of `rect` inside `within` once `covers` are taken out, as rectangles that do not overlap. */
export function cutOut(rect: Rect, within: Rect, covers: ReadonlyArray<Rect>): ReadonlyArray<Rect> {
  const between = (x: number, y: number, x2: number, y2: number): ReadonlyArray<Rect> =>
    x2 > x && y2 > y ? [{ x, y, w: x2 - x, h: y2 - y }] : [];
  const shown = between(
    Math.max(rect.x, within.x),
    Math.max(rect.y, within.y),
    Math.min(right(rect), right(within)),
    Math.min(bottom(rect), bottom(within)),
  );
  return covers.reduce(
    (pieces, cover) =>
      pieces.flatMap((piece) => {
        if (overlapOf(piece, cover, 0) === 0) return [piece];
        const top = Math.max(piece.y, cover.y);
        const base = Math.min(bottom(piece), bottom(cover));
        return [
          ...between(piece.x, piece.y, right(piece), top),
          ...between(piece.x, base, right(piece), bottom(piece)),
          ...between(piece.x, top, cover.x, base),
          ...between(right(cover), top, right(piece), base),
        ];
      }),
    shown,
  );
}

export type Edge = "left" | "right" | "top" | "bottom";
/** Less of a card than this on screen, in pixels, counts as none: the dock covers that much. */
const SLIVER = 80;

/** The edge of the area a card is past, or null while enough of it is on screen. */
export function edgePast(view: View, box: Rect, area: Size): Edge | null {
  const { x, y, w, h } = toScreen(view, box);
  const across = Math.min(SLIVER, w);
  const down = Math.min(SLIVER, h);
  const past = [
    ["left", across - (x + w)],
    ["right", x + across - area.width],
    ["top", down - (y + h)],
    ["bottom", y + down - area.height],
  ] as const;
  const [edge, by] = past.reduce((most, next) => (next[1] > most[1] ? next : most));
  return by > 0 ? edge : null;
}
