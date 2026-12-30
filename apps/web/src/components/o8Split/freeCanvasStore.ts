import * as Schema from "effect/Schema";
import { create } from "zustand";

import { type Boxes, HOME_VIEW, type View } from "./freeCanvas";
import type { Rect } from "./splitLayout";

const STORAGE_KEY = "o8:free-canvas:v1";

const Box = Schema.Struct({
  x: Schema.Finite,
  y: Schema.Finite,
  w: Schema.Finite,
  h: Schema.Finite,
});
const Label = Schema.Struct({
  /** Its lower left corner. */
  x: Schema.Finite,
  y: Schema.Finite,
  text: Schema.String,
  /** The cards it has a line to. */
  to: Schema.Array(Schema.String),
});
export type Label = typeof Label.Type;
const Size = Schema.Struct({ width: Schema.Finite, height: Schema.Finite });
/**
 * What the window's size did to the cards along one axis: from `pivot`, a point on the canvas, on
 * they are `ratio` as large. On screen the pivot went from `from` to `to`.
 */
const Squeeze = Schema.Struct({
  pivot: Schema.Finite,
  from: Schema.Finite,
  to: Schema.Finite,
  ratio: Schema.Finite,
});
export type Squeeze = typeof Squeeze.Type;
const Fit = Schema.Struct({ x: Squeeze, y: Squeeze, zoom: Schema.Finite });
export type Fit = typeof Fit.Type;
export const StoredCanvas = Schema.Struct({
  /** Whether the open canvas is on, rather than the tiled layout. */
  free: Schema.Boolean,
  view: Schema.Struct({ x: Schema.Finite, y: Schema.Finite, zoom: Schema.Finite }),
  boxes: Schema.Record(Schema.String, Box),
  /** Pane ids, the front card last. */
  order: Schema.Array(Schema.String),
  /** Whether the main chat is put away. */
  away: Schema.Boolean,
  /** The one card kept in the corner of the screen. Its box is where it goes back to. */
  cornered: Schema.optionalKey(Schema.NullOr(Schema.String)),
  /** Text on the canvas itself. */
  labels: Schema.optionalKey(Schema.Record(Schema.String, Label)),
  /** The window the cards were arranged in, the one they fit now, and what that took. */
  arranged: Schema.optionalKey(
    Schema.NullOr(Schema.Struct({ window: Size, now: Size, fit: Schema.NullOr(Fit) })),
  ),
});
export type StoredCanvas = typeof StoredCanvas.Type;

const decodeStored = Schema.decodeUnknownSync(Schema.fromJsonString(StoredCanvas));
const EMPTY: StoredCanvas = { free: false, view: HOME_VIEW, boxes: {}, order: [], away: false };

function readStored(): StoredCanvas {
  try {
    const stored = decodeStored(window.localStorage.getItem(STORAGE_KEY) ?? "");
    return stored.view.zoom > 0 ? stored : EMPTY;
  } catch {
    return EMPTY;
  }
}

interface Passing {
  /** On while a button, rather than the hand, moves the view. */
  readonly gliding: boolean;
  /** A card that came forward while too small to use, and so is not the one in use. */
  readonly passed: string | null;
}
export const useFreeCanvas = create<StoredCanvas & Passing>(() => ({
  ...readStored(),
  gliding: false,
  passed: null,
}));

export function keepFreeCanvas(): void {
  const { gliding: _gliding, passed: _passed, ...stored } = useFreeCanvas.getState();
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
  } catch {
    // A full or blocked storage keeps the canvas for this session only.
  }
}

export function setFreeCanvas(change: Partial<StoredCanvas>): void {
  useFreeCanvas.setState(change);
  keepFreeCanvas();
}

/** Follows the hand: nothing is stored until `keepFreeCanvas`. */
export const moveView = (view: View) => useFreeCanvas.setState({ view, gliding: false });
export const moveBoxes = (moved: Boxes, movedLabels: Readonly<Record<string, Label>> = {}) =>
  useFreeCanvas.setState(({ boxes, labels }) => ({
    boxes: { ...boxes, ...moved },
    labels: { ...labels, ...movedLabels },
  }));
export const moveBox = (id: string, box: Rect) => moveBoxes({ [id]: box });

let glide: ReturnType<typeof setTimeout> | undefined;
/** Moves the view, and cards, in one short slide. */
export function glideTo(change: Partial<Pick<StoredCanvas, "view" | "boxes" | "labels">>): void {
  clearTimeout(glide);
  useFreeCanvas.setState({ ...change, gliding: true });
  keepFreeCanvas();
  glide = setTimeout(() => useFreeCanvas.setState({ gliding: false }), 260);
}

/** Brings a card forward, and into use unless it was only held by its name. */
export function raise(id: string, use = true): void {
  const { order, passed } = useFreeCanvas.getState();
  const front = order.at(-1) === id;
  if (use ? passed === id : !front) useFreeCanvas.setState({ passed: use ? null : id });
  if (!front) setFreeCanvas({ order: [...order.filter((at) => at !== id), id] });
}
