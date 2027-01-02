import type { ScopedThreadRef } from "@oper8/contracts/environment";

import { useRightPanelStore } from "../../rightPanelStore";
import { addLabel, labelBox, labelsOf, labelsWith, packWithLabels } from "./canvasLabels";
import { REVIEWS_PANE, cardOf, isCardPane } from "./canvasCards";
import { isMediaPane, mediaAspect } from "./canvasMedia";
import { NEAR } from "./cardSteps";
import {
  panView,
  type Point,
  type Size,
  type View,
  boundsOf,
  fitView,
  freePlace,
  placeNear,
  overlapOf,
  revealBox,
  toCanvas,
  visibleArea,
  zoomTo,
} from "./freeCanvas";
import { rememberTidy, takeTidy } from "./closedPanes";
import {
  moveView,
  type StoredCanvas,
  glideTo,
  raise,
  setFreeCanvas,
  useFreeCanvas,
} from "./freeCanvasStore";
import { canvasSize } from "./mediaPlacement";
import {
  type LayoutNode,
  MAIN_PANE,
  MAX_PANES,
  type Rect,
  type SplitSide,
  dropPane,
  listPanes,
  measureLayout,
  tidyLayout,
} from "./splitLayout";
import { setSplitLayout, togglePaneExpanded, useSplitLayoutStore } from "./splitLayoutStore";

/** The open canvas has room for more than the tiled one, and still only so many live chats. */
const MAX_CARDS = 24;
const THREAD: Size = { width: 600, height: 680 };
const SIZES: Readonly<Record<string, Size>> = {
  web: { width: 880, height: 620 },
  terminal: { width: 640, height: 400 },
  files: { width: 680, height: 620 },
  changes: { width: 760, height: 640 },
  notes: { width: 520, height: 560 },
  subagents: { width: 400, height: 520 },
  "pull-request": { width: 640, height: 680 },
  issue: { width: 600, height: 640 },
};
const REVIEWS: Size = { width: 520, height: 600 };
const MEDIA_SIDE = 460;
/** A new card makes the others no smaller than this, and the view slides over instead. */
const STEP_BACK = 0.8;
/** What the bar takes on the left, which new cards leave clear. */
const DOCK = 56;
/** Small enough to put aside, large enough to grab. */
export const LEAST: Size = { width: 260, height: 160 };
export const LEAST_MEDIA: Size = { width: 96, height: 72 };

/** The card kept in the corner, and how far from the edges it is. */
const CORNER: Size = { width: 380, height: 400 };
export const CORNER_GAP = 12;

const state = () => useFreeCanvas.getState();
const panesNow = () => listPanes(useSplitLayoutStore.getState().root);
export const paneLimit = () => (state().free ? MAX_CARDS : MAX_PANES);

/** The cards on the open canvas, the back one first, without the one kept in the corner. */
export function cardsOn(
  { boxes, order, away, cornered }: Pick<StoredCanvas, "boxes" | "order" | "away" | "cornered">,
  root: LayoutNode,
): ReadonlyArray<readonly [string, Rect]> {
  const panes = new Set(listPanes(root));
  return order.flatMap((id) => {
    const box = boxes[id];
    return box && panes.has(id) && id !== cornered && !(away && id === MAIN_PANE)
      ? [[id, box] as const]
      : [];
  });
}
export const shownBoxes = () => cardsOn(state(), useSplitLayoutStore.getState().root);
export const areaInView = (view: View) => visibleArea(view, canvasSize());
export const shownLabels = () => {
  const cards = new Set(shownBoxes().map(([id]) => id));
  return labelsWith(labelsOf(state()), (id) => cards.has(id));
};
const labelRects = () => Object.entries(shownLabels()).map(([id, label]) => labelBox(id, label));
export const shownRects = () => [...shownBoxes().map(([, box]) => box), ...labelRects()];

/** `kind` is for a card that is not there yet. */
export function sizeOf(id: string, kind: string | undefined = cardOf(id)?.tool.kind): Size {
  if (isMediaPane(id)) {
    const aspect = mediaAspect(id) ?? 1.5;
    return aspect >= 1
      ? { width: MEDIA_SIDE, height: MEDIA_SIDE / aspect }
      : { width: MEDIA_SIDE * aspect, height: MEDIA_SIDE };
  }
  const { width, height } = canvasSize();
  const size =
    id === REVIEWS_PANE ? REVIEWS : isCardPane(id) ? (SIZES[kind ?? ""] ?? THREAD) : THREAD;
  return {
    width: Math.min(size.width, Math.max(LEAST.width, width - 48)),
    height: Math.min(size.height, Math.max(LEAST.height, height - 48)),
  };
}

function clearArea(view: View): Rect {
  const area = areaInView(view);
  const dock = DOCK / view.zoom;
  return { ...area, x: area.x + dock, w: area.w - dock };
}

export interface CardSpot {
  readonly beside?: { readonly id: string; readonly side: SplitSide };
  /** The middle of the card's header, in canvas pixels. */
  readonly at?: Point;
  /** Instead of the size its kind starts with. */
  readonly size?: Size;
  /** Exactly here. Whoever says so also brings it into view. */
  readonly box?: Rect | undefined;
}

/** Gives a pane its box, in front, before the pane is there or after. */
function placeCard(id: string, spot: CardSpot = {}): void {
  const { boxes, order, view } = state();
  const size = spot.size ?? sizeOf(id);
  const taken = [
    ...shownBoxes().flatMap(([other, box]) => (other === id ? [] : [box])),
    ...labelRects(),
  ];
  const beside = spot.beside && boxes[spot.beside.id];
  const box =
    spot.box ??
    (spot.at
      ? { x: spot.at.x - size.width / 2, y: spot.at.y - 20, w: size.width, h: size.height }
      : spot.beside && beside
        ? placeNear(size, beside, spot.beside.side, taken)
        : freePlace(size, taken, clearArea(view)));
  setFreeCanvas({
    boxes: { ...boxes, [id]: box },
    order: [...order.filter((at) => at !== id), id],
    ...(id === MAIN_PANE ? { away: false } : {}),
    ...(id === state().cornered ? { cornered: null } : {}),
  });
  if (!state().free || spot.box) return;
  // One put at a point stays there: the view only slides over as far as its edges need.
  if (spot.at) glideTo({ view: revealBox(view, box, canvasSize(), DOCK) });
  else reveal(id);
}

export function reveal(id: string): void {
  const { boxes, view, cornered } = state();
  const box = boxes[id];
  if (!box || id === cornered) return;
  const next = revealBox(view, box, canvasSize(), DOCK);
  if (next === view) return;
  // Stepping back a little shows the card with everything it was added to.
  const all = boundsOf([...shownRects(), box]) ?? box;
  const whole = viewOf([all]);
  if (whole.zoom >= Math.min(1, view.zoom))
    glideTo({ view: revealBox(view, all, canvasSize(), DOCK) });
  else glideTo({ view: whole.zoom >= STEP_BACK ? whole : next });
}

/** Shows one card, close enough to read, and marks it for a moment. */
export function goToCard(id: string): void {
  const { expanded } = useSplitLayoutStore.getState();
  if (expanded !== null && expanded !== id) togglePaneExpanded(id);
  if (state().free) {
    if (id === MAIN_PANE) setFreeCanvas({ away: false });
    raise(id);
    const { boxes, view, cornered } = state();
    const box = boxes[id];
    if (box && id !== cornered)
      glideTo({
        view: view.zoom < NEAR ? viewOf([box]) : revealBox(view, box, canvasSize(), DOCK),
      });
  }
  requestAnimationFrame(() => markCard(id));
}

function markCard(id: string): void {
  const pane = document.querySelector(`[data-o8-pane="${CSS.escape(id)}"]`);
  const card = pane?.matches("[data-o8-docked]") ? pane.querySelector("[data-chat-column]") : pane;
  const zoom = state().free ? state().view.zoom : 1;
  const mark = (color: string) => ({
    outline: `${3 / zoom}px solid ${color}`,
    outlineOffset: state().free ? `${2 / zoom}px` : "-7px",
  });
  card?.animate([mark("var(--primary)"), mark("var(--primary)"), mark("transparent")], {
    duration: 1400,
  });
}

/** Gives every pane that has none a box, and forgets the boxes of panes that are gone. */
export function settleBoxes(): void {
  const { free, boxes, order } = state();
  if (!free) return;
  const panes = panesNow();
  const placed = new Set(panes);
  if (Object.keys(boxes).some((id) => !placed.has(id))) {
    setFreeCanvas({
      boxes: Object.fromEntries(Object.entries(boxes).filter(([id]) => placed.has(id))),
      order: order.filter((id) => placed.has(id)),
    });
  }
  const { cornered } = state();
  if (cornered && !placed.has(cornered)) setFreeCanvas({ cornered: null });
  for (const id of panes) if (!state().boxes[id]) placeCard(id);
}
useSplitLayoutStore.subscribe(settleBoxes);

/** Turns the tiled panes loose: each starts where it was, as a card. */
function freeBoxes(): Record<string, Rect> {
  const { width, height } = canvasSize();
  const { panes } = measureLayout(useSplitLayoutStore.getState().root);
  if (panes.size === 1) {
    const w = Math.min(THREAD.width, width - DOCK - 32);
    return { [MAIN_PANE]: { x: DOCK + 16, y: 32, w, h: Math.min(760, height - 96) } };
  }
  return Object.fromEntries(
    [...panes].map(([id, rect]) => {
      const box = {
        x: DOCK + rect.x * (width - DOCK) + 8,
        y: rect.y * height + 10,
        w: rect.w * (width - DOCK) - 16,
        h: rect.h * height - 20,
      };
      const aspect = isMediaPane(id) ? mediaAspect(id) : undefined;
      if (aspect === undefined) return [id, box];
      const w = Math.min(box.w, box.h * aspect);
      return [id, { x: box.x, y: box.y, w, h: w / aspect }];
    }),
  );
}

export function openFreeCanvas(): void {
  const { boxes, order } = state();
  const panes = panesNow();
  const known = panes.every((id) => boxes[id]);
  setFreeCanvas(
    known
      ? { free: true }
      : {
          free: true,
          view: { x: 0, y: 0, zoom: 1 },
          boxes: freeBoxes(),
          order: [...panes.filter((id) => !order.includes(id)), ...order],
          away: false,
          arranged: null,
        },
  );
}

/** Back to the tiled layout, which lines up what the open canvas gathered. */
export function closeFreeCanvas(): void {
  setFreeCanvas({ free: false });
  const { root } = useSplitLayoutStore.getState();
  if (listPanes(root).length > 3) setSplitLayout(tidyLayout(root));
}

/** Takes the main chat off the open canvas, with its side panel. Its thread stays the open one. */
export function putChatAway(threadRef: ScopedThreadRef | null): void {
  if (threadRef) useRightPanelStore.getState().close(threadRef);
  setFreeCanvas({ away: true });
}

export function bringChatBack(): void {
  setFreeCanvas({ away: false });
  raise(MAIN_PANE);
  reveal(MAIN_PANE);
}

/**
 * The main chat, just opened: in front, and slid into view when less than half of it is on screen.
 * A new one comes all the way in, since its message box is what it was opened for.
 */
export function showOpenedChat(isNew: boolean): void {
  const { free, boxes, view, away, cornered } = state();
  if (!free) return;
  if (away) return bringChatBack();
  const box = boxes[MAIN_PANE];
  if (!box || cornered === MAIN_PANE) return;
  raise(MAIN_PANE);
  const area = areaInView(view);
  const most = Math.min(box.w, area.w) * Math.min(box.h, area.h);
  if (!isNew && overlapOf(box, area) >= most / 2) return;
  const next = revealBox(view, box, canvasSize(), DOCK);
  if (next !== view) glideTo({ view: next });
}

/** Full size, so it can be read, and cut down to fit the corner. A photo keeps its shape. */
export function cornerSize(id: string, box: Rect): Size {
  if (!isMediaPane(id)) return { width: CORNER.width, height: Math.min(CORNER.height, box.h) };
  const fit = Math.min(1, CORNER.width / box.w, CORNER.height / box.h);
  return { width: box.w * fit, height: box.h * fit };
}

/** Keeps a card in the corner while the view moves, or puts it back where it was. */
export function toggleCorner(id: string): void {
  if (state().cornered !== id) return setFreeCanvas({ cornered: id });
  setFreeCanvas({ cornered: null });
  goToCard(id);
}

export function tidyFreeCanvas(): void {
  const { boxes: before, view } = state();
  const labelsBefore = labelsOf(state());
  const { width, height } = canvasSize();
  const { boxes, labels } = packWithLabels(shownBoxes(), shownLabels(), {
    width: width - DOCK,
    height,
  });
  rememberTidy({ before, after: boxes, labelsBefore, labelsAfter: labels, view });
  const rects = Object.entries(labels).map(([id, label]) => labelBox(id, label));
  glideTo({
    boxes: { ...before, ...boxes },
    labels: { ...labelsBefore, ...labels },
    view: viewOf([...Object.values(boxes), ...rects]),
  });
}

/** Starts a label on a card, at a point, or where there is room. */
export const writeLabel = (spot: Parameters<typeof addLabel>[0]) =>
  addLabel(spot, shownRects(), clearArea(state().view), canvasSize());

/** Puts back what tidying moved, except cards moved by hand since. False when there is nothing. */
export function undoTidy(): boolean {
  const tidy = takeTidy();
  if (!tidy) return false;
  const { free, boxes } = state();
  const moved = Object.keys(tidy.after).filter((id) => boxes[id] && boxes[id] === tidy.after[id]);
  if (!free || moved.length === 0) return false;
  const back = Object.fromEntries(
    moved.flatMap((id) => {
      const box = tidy.before[id];
      return box ? [[id, box] as const] : [];
    }),
  );
  const labels = labelsOf(state());
  const labelsBack = Object.fromEntries(
    Object.entries(tidy.labelsBefore).filter(
      ([id]) => labels[id] && labels[id] === tidy.labelsAfter[id],
    ),
  );
  glideTo({
    boxes: { ...boxes, ...back },
    labels: { ...labels, ...labelsBack },
    view: tidy.view,
  });
  return true;
}

function viewOf(boxes: ReadonlyArray<Rect>): View {
  const { width, height } = canvasSize();
  const view = fitView(boxes, { width: width - DOCK, height });
  return { ...view, x: view.x + DOCK };
}
export const showCards = (ids: ReadonlyArray<string>) =>
  glideTo({ view: viewOf(shownBoxes().flatMap(([id, box]) => (ids.includes(id) ? [box] : []))) });
export const showEverything = () => glideTo({ view: viewOf(shownRects()) });

export const middle = (): Point => {
  const { width, height } = canvasSize();
  return { x: width / 2, y: height / 2 };
};
export const resetZoom = () => glideTo({ view: zoomTo(state().view, 1, middle()) });
export const zoomBy = (by: number) => {
  const { view } = state();
  glideTo({ view: zoomTo(view, view.zoom * by, middle()) });
};

export function panBy(x: number, y: number): void {
  moveView(panView(state().view, { x, y }, shownRects(), canvasSize()));
}

/** Puts the middle of the screen over a point of the canvas, short of losing every card. */
export function slideTo(point: Point): void {
  const { view } = state();
  const at = middle();
  const by = { x: at.x - point.x * view.zoom - view.x, y: at.y - point.y * view.zoom - view.y };
  glideTo({ view: panView(view, by, shownRects(), canvasSize()) });
}

export const pointOnCanvas = (point: Point): Point => toCanvas(state().view, point);

/** The main pane takes the box of `from`, or none yet, and leaves its own to `left`. */
export function followMain(from: string | null, left: string | null): void {
  const { boxes, order, cornered } = state();
  const rename = (id: string) =>
    id === from ? [MAIN_PANE] : id !== MAIN_PANE ? [id] : left === null ? [] : [left];
  setFreeCanvas({
    boxes: Object.fromEntries(
      Object.entries(boxes).flatMap(([id, box]) => rename(id).map((to) => [to, box] as const)),
    ),
    order: order.flatMap(rename),
    ...(cornered === from ? { cornered: null } : {}),
    labels: Object.fromEntries(
      Object.entries(labelsOf(state())).map(([id, label]) => [
        id,
        { ...label, to: label.to.flatMap(rename) },
      ]),
    ),
  });
}

/** Gives a pane a card, or moves the one it has. False when the canvas is full. */
export function addCard(id: string, spot: CardSpot = {}): boolean {
  const { root } = useSplitLayoutStore.getState();
  const open = listPanes(root);
  if (!open.includes(id) && open.length >= MAX_CARDS) return false;
  placeCard(id, spot);
  if (!open.includes(id)) setSplitLayout(dropPane(root, id, MAIN_PANE, "right", MAX_CARDS));
  return true;
}
