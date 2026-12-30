import { useEffect } from "react";

import { labelsOf } from "./canvasLabels";
import { isMediaPane } from "./canvasMedia";
import { boundsOf, edgePast, type Size, toScreen, type View } from "./freeCanvas";
import { shownBoxes } from "./freeCanvasActions";
import {
  type Fit,
  keepFreeCanvas,
  type Squeeze,
  type StoredCanvas,
  useFreeCanvas,
} from "./freeCanvasStore";
import { canvasSize } from "./mediaPlacement";
import type { Rect } from "./splitLayout";

type Cards = Pick<StoredCanvas, "view" | "boxes" | "labels">;

const GAP = 16;
/** Below this a card is no use, and the view steps back instead. */
const READABLE: Size = { width: 300, height: 220 };
const ZOOM_MIN = 0.25;

const place = ({ pivot, ratio }: Squeeze, at: number) => pivot + (at - pivot) * ratio;
const undo = (squeeze: Squeeze): Squeeze => ({
  pivot: squeeze.pivot,
  from: squeeze.to,
  to: squeeze.from,
  ratio: 1 / squeeze.ratio,
});
const reverse = ({ x, y, zoom }: Fit): Fit => ({ x: undo(x), y: undo(y), zoom: 1 / zoom });

/** The canvas after a squeeze. The point under `from` on screen ends up under `to`. */
function squeeze({ view, boxes, labels }: Cards, { x, y, zoom }: Fit): Cards {
  const next = view.zoom * zoom;
  const slide = (axis: Squeeze, start: number) =>
    axis.to - place(axis, (axis.from - start) / view.zoom) * next;
  const even =
    Math.min(x.ratio, y.ratio) < 1 ? Math.min(x.ratio, y.ratio) : Math.max(x.ratio, y.ratio);
  return {
    view: { x: slide(x, view.x), y: slide(y, view.y), zoom: next },
    boxes: Object.fromEntries(
      Object.entries(boxes).map(([id, box]) => {
        const media = isMediaPane(id);
        return [
          id,
          {
            x: place(x, box.x),
            y: place(y, box.y),
            w: box.w * (media ? even : x.ratio),
            h: box.h * (media ? even : y.ratio),
          },
        ];
      }),
    ),
    labels: Object.fromEntries(
      Object.entries(labels ?? {}).map(([id, label]) => [
        id,
        { ...label, x: place(x, label.x), y: place(y, label.y) },
      ]),
    ),
  };
}

/**
 * What it takes for the cards in view to fit a smaller canvas: they slide over while there is room
 * beside them, then get smaller, and the view steps back once they would be too small to read.
 */
export function fitCards(view: View, cards: ReadonlyArray<Rect>, from: Size, to: Size): Fit | null {
  const inView = cards.filter((box) => edgePast(view, box, from) === null);
  const bounds = boundsOf(inView);
  if (!bounds) return null;
  const shown = toScreen(view, bounds);
  const axis = (start: number, size: number, before: number, now: number, least: number) => {
    const low = Math.max(0, start);
    const high = Math.min(before, start + size);
    const room = now - Math.min(GAP, before - high);
    const first = Math.min(low, Math.max(Math.min(low, GAP), room - (high - low)));
    return { low, first, need: Math.min(1, (room - first) / (high - low)), least };
  };
  const smallest = (side: "w" | "h") => Math.min(...inView.map((box) => box[side]));
  const x = axis(
    shown.x,
    shown.w,
    from.width,
    to.width,
    Math.min(1, READABLE.width / smallest("w")),
  );
  const y = axis(
    shown.y,
    shown.h,
    from.height,
    to.height,
    Math.min(1, READABLE.height / smallest("h")),
  );
  const zoom = Math.max(ZOOM_MIN / view.zoom, Math.min(1, x.need / x.least, y.need / y.least));
  if (x.need === 1 && y.need === 1 && x.first === x.low && y.first === y.low) return null;
  const along = ({ low, first, need }: typeof x, start: number): Squeeze => ({
    pivot: (low - start) / view.zoom,
    from: low,
    to: first,
    ratio: Math.min(1, need / zoom),
  });
  return { x: along(x, view.x), y: along(y, view.y), zoom };
}

const windowSize = (): Size => ({ width: window.innerWidth, height: window.innerHeight });

/** Undoes what an earlier size did, then fits what is in view into the window as it is now. */
export function fitToWindow(): void {
  const canvas = useFreeCanvas.getState();
  const { free, arranged, view, boxes } = canvas;
  const now = windowSize();
  const area = canvasSize();
  if (!free || area.width < 200 || area.height < 200) return;
  if (!arranged) return useFreeCanvas.setState({ arranged: { window: now, now, fit: null } });
  if (now.width === arranged.now.width && now.height === arranged.now.height) return;
  const cards: Cards = { view, boxes, labels: labelsOf(canvas) };
  const whole = arranged.fit ? squeeze(cards, reverse(arranged.fit)) : cards;
  // Only the window counts: the side panel and the list open and close over the cards.
  const before = {
    width: area.width + arranged.window.width - now.width,
    height: area.height + arranged.window.height - now.height,
  };
  const visible = shownBoxes().flatMap(([id]) => whole.boxes[id] ?? []);
  const fit = fitCards(whole.view, visible, before, area);
  useFreeCanvas.setState({
    ...(fit ? squeeze(whole, fit) : whole),
    arranged: { window: fit ? arranged.window : now, now, fit },
    gliding: false,
  });
}

/** Cards that fit the window keep fitting when it gets smaller, and get their size back after. */
export function useWindowFit(): void {
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- the window's size lives outside React
  useEffect(() => {
    let frame = 0;
    let settle: ReturnType<typeof setTimeout> | undefined;
    const follow = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(fitToWindow);
      clearTimeout(settle);
      settle = setTimeout(keepFreeCanvas, 300);
    };
    follow();
    window.addEventListener("resize", follow);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(settle);
      window.removeEventListener("resize", follow);
    };
  }, []);
}
