import { create } from "zustand";

import type { Point, Size } from "./freeCanvas";
import { goToCard, openFreeCanvas } from "./freeCanvasActions";
import { type StoredCanvas, useFreeCanvas } from "./freeCanvasStore";
import { MAIN_PANE, type Rect, listPanes } from "./splitLayout";
import { expandPane, useSplitLayoutStore } from "./splitLayoutStore";

/**
 * The steps of the tour, and what each one shows. Every row of the canvas's lists and menus names
 * its topic here, so a new one does not compile until the tour has a place for it.
 */
export const TOUR = [
  { id: "move", shows: ["show-everything"] },
  {
    id: "add",
    shows: [
      "add-here",
      "web",
      "terminal",
      "files",
      "changes",
      "notes",
      "subagents",
      "map",
      "pull-request",
      "reviews",
      "symon",
      "photo",
      "text",
      "bring-back",
    ],
  },
  {
    id: "card",
    shows: ["fill", "corner", "label", "side-panel", "spread", "use-as-backdrop", "close"],
  },
  {
    id: "arrange",
    shows: [
      "tidy",
      "pick",
      "find",
      "saved-layouts",
      "backdrop",
      "edge",
      "free",
      "tiled",
      "away",
      "back",
      "agents",
      "close-beside",
      "tour",
    ],
  },
  { id: "ball", shows: [] },
  { id: "ask", shows: [] },
] as const;
export type TourStep = (typeof TOUR)[number]["id"];
export type TourTopic = (typeof TOUR)[number]["shows"][number];

const SEEN_KEY = "o8:canvas-tour:v1";

interface Before {
  readonly canvas: StoredCanvas;
  readonly count: number;
}
const now = (): Before => ({
  canvas: useFreeCanvas.getState(),
  count: listPanes(useSplitLayoutStore.getState().root).length,
});

/** The step that shows, or null, and how the canvas was when it came up. */
export const useCanvasTour = create<{ readonly at: number | null; readonly before: Before }>(
  () => ({ at: null, before: now() }),
);

export function goToStep(to: number): void {
  const at = Math.max(0, Math.min(TOUR.length - 1, to));
  // The last step is about the message box, which may be far off by now.
  if (TOUR[at]?.id === "ask") goToCard(MAIN_PANE);
  useCanvasTour.setState({ at, before: now() });
}
export const endCanvasTour = () => useCanvasTour.setState({ at: null });

export function startCanvasTour(): void {
  if (!useFreeCanvas.getState().free) openFreeCanvas();
  expandPane(null);
  try {
    window.localStorage.setItem(SEEN_KEY, "1");
  } catch {
    // Blocked storage only means it comes up once more.
  }
  goToStep(0);
}

/** Opens the free canvas, with the tour the first time. */
export function openFreeCanvasWithTour(): void {
  openFreeCanvas();
  try {
    if (window.localStorage.getItem(SEEN_KEY) === null) startCanvasTour();
  } catch {
    // Without storage it would come up every time.
  }
}

/** Whether what the step suggests has been done since it came up. */
export function hasTried(step: TourStep, { canvas, count }: Before, after: Before): boolean {
  switch (step) {
    case "move":
    case "ball":
      return after.canvas.view !== canvas.view;
    case "add":
      return after.count > count;
    case "card":
    case "arrange":
      return after.canvas.boxes !== canvas.boxes;
    case "ask":
      return false;
  }
}

const GAP = 14;
const EDGE = 12;

/** Puts the tour's card beside what is lit, where it fits, or low in the middle without anything lit. */
export function placeTourCard(lit: Rect | null, card: Size, area: Size): Point {
  const within = (value: number, size: number, most: number) =>
    Math.max(EDGE, Math.min(value, most - size - EDGE));
  if (!lit) return { x: (area.width - card.width) / 2, y: area.height - card.height - 40 };
  const x = within(lit.x + lit.w / 2 - card.width / 2, card.width, area.width);
  const y = within(lit.y + lit.h / 2 - card.height / 2, card.height, area.height);
  const right = lit.x + lit.w + GAP;
  if (right + card.width + EDGE <= area.width) return { x: right, y };
  const below = lit.y + lit.h + GAP;
  if (below + card.height + EDGE <= area.height) return { x, y: below };
  return { x, y: within(lit.y - GAP - card.height, card.height, area.height) };
}
