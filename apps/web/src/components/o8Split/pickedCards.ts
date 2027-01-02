import { type PointerEvent, useRef } from "react";
import { create } from "zustand";

import { type Labels, labelBox, labelsOf, packWithLabels } from "./canvasLabels";
import { rememberTidy } from "./closedPanes";
import { type Boxes, type Point, boundsOf, freePlace, revealBox, touches } from "./freeCanvas";
import { areaInView, pointOnCanvas, shownBoxes, shownLabels } from "./freeCanvasActions";
import { glideTo, moveBoxes, useFreeCanvas } from "./freeCanvasStore";
import { canvasSize } from "./mediaPlacement";
import type { Rect } from "./splitLayout";

/** Cards and labels held together on the open canvas, for as long as they are picked. */
export const usePicked = create<{
  readonly ids: ReadonlyArray<string>;
  /** The box being drawn around cards, in canvas pixels. */
  readonly drawn: Rect | null;
  /** The next drag draws a box, wherever it starts. */
  readonly asked: boolean;
}>(() => ({ ids: [], drawn: null, asked: false }));

export const askToPick = () => usePicked.setState({ ids: [], asked: true });
export function dropPicked(): void {
  const { ids, asked } = usePicked.getState();
  if (ids.length > 0 || asked) usePicked.setState({ ids: [], asked: false });
}
export function pickOnly(id: string): void {
  const { ids } = usePicked.getState();
  if (ids.length !== 1 || ids[0] !== id) usePicked.setState({ ids: [id] });
}
export const togglePicked = (id: string) =>
  usePicked.setState(({ ids }) => ({
    ids: ids.includes(id) ? ids.filter((other) => other !== id) : [...ids, id],
  }));

interface Group {
  readonly boxes: Boxes;
  readonly labels: Labels;
}

/** What moves with a card or a label: all that is picked when it is, and the labels of only those cards. */
export function heldWith(id: string): Group {
  const { ids } = usePicked.getState();
  const held = ids.includes(id) ? ids : [id];
  const follows = (to: ReadonlyArray<string>) =>
    to.length > 0 && to.every((card) => held.includes(card));
  return {
    boxes: Object.fromEntries(shownBoxes().filter(([other]) => held.includes(other))),
    labels: Object.fromEntries(
      Object.entries(shownLabels()).filter(
        ([other, { to }]) => held.includes(other) || follows(to),
      ),
    ),
  };
}

const shift = <Item extends Point>(items: Readonly<Record<string, Item>>, by: Point) =>
  Object.fromEntries(
    Object.entries(items).map(([id, item]) => [
      id,
      { ...item, x: item.x + by.x, y: item.y + by.y },
    ]),
  );

/** Puts a group that far from where it was picked up. */
export const moveGroup = ({ boxes, labels }: Group, by: Point) =>
  moveBoxes(shift(boxes, by), shift(labels, by));

/** Draws a box and picks every card it touches. With Shift, on top of what was picked. */
export function usePickBox() {
  const heldRef = useRef<{ x: number; y: number; ids: ReadonlyArray<string> } | null>(null);
  const pointAt = (event: PointerEvent<HTMLElement>) => {
    const canvas = event.currentTarget.getBoundingClientRect();
    return pointOnCanvas({ x: event.clientX - canvas.x, y: event.clientY - canvas.y });
  };
  const end = () => {
    if (heldRef.current) usePicked.setState({ drawn: null, asked: false });
    heldRef.current = null;
  };
  return {
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      if (event.button !== 0) return;
      event.preventDefault();
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      event.currentTarget.setPointerCapture(event.pointerId);
      heldRef.current = {
        ...pointAt(event),
        ids: event.shiftKey ? usePicked.getState().ids : [],
      };
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      const from = heldRef.current;
      if (!from) return;
      const to = pointAt(event);
      const drawn = {
        x: Math.min(from.x, to.x),
        y: Math.min(from.y, to.y),
        w: Math.abs(to.x - from.x),
        h: Math.abs(to.y - from.y),
      };
      const labels = Object.entries(shownLabels()).map(
        ([id, label]) => [id, labelBox(id, label)] as const,
      );
      const inside = [...shownBoxes(), ...labels].flatMap(([id, box]) =>
        touches(box, drawn) ? [id] : [],
      );
      usePicked.setState({ drawn, ids: [...new Set([...from.ids, ...inside])] });
    },
    onPointerUp: end,
    onPointerCancel: end,
  };
}

/** Lines up only what is picked, where it is, or in the nearest room if others are in the way. */
export function tidyPicked(): void {
  const { ids } = usePicked.getState();
  const { boxes: before, view, ...canvas } = useFreeCanvas.getState();
  const labelsBefore = labelsOf(canvas);
  const shown = shownBoxes();
  const cards = shown.filter(([id]) => ids.includes(id));
  const others = shown.flatMap(([id, box]) => (ids.includes(id) ? [] : [box]));
  const labels = Object.fromEntries(
    Object.entries(shownLabels()).filter(
      ([id, { to }]) => ids.includes(id) || to.some((card) => ids.includes(card)),
    ),
  );
  const boundsWith = (group: Group) =>
    boundsOf([
      ...Object.values(group.boxes),
      ...Object.entries(group.labels).map(([id, label]) => labelBox(id, label)),
    ]);
  const from = boundsWith({ boxes: Object.fromEntries(cards), labels });
  const packed = packWithLabels(cards, labels, canvasSize());
  const size = boundsWith(packed);
  if (!from || !size) return;
  const here = { x: from.x, y: from.y, w: size.w, h: size.h };
  const at = others.some((box) => touches(box, here))
    ? freePlace({ width: size.w, height: size.h }, others, areaInView(view), {
        x: from.x + from.w / 2,
        y: from.y + from.h / 2,
      })
    : here;
  const after = shift(packed.boxes, at);
  const labelsAfter = shift(packed.labels, at);
  rememberTidy({ before, after, labelsBefore, labelsAfter, view });
  glideTo({
    boxes: { ...before, ...after },
    labels: { ...labelsBefore, ...labelsAfter },
    view: revealBox(view, at, canvasSize()),
  });
}
