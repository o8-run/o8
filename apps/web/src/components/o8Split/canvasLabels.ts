import { create } from "zustand";

import { randomUUID } from "../../lib/utils";
import {
  type Boxes,
  type Point,
  type Size,
  evenColumns,
  freePlace,
  packBoxes,
  placeBeside,
  revealBox,
} from "./freeCanvas";
import { isMediaPane } from "./canvasMedia";
import { type Label, type StoredCanvas, setFreeCanvas, useFreeCanvas } from "./freeCanvasStore";
import { MAIN_PANE, type Rect } from "./splitLayout";

export type Labels = Readonly<Record<string, Label>>;

const PREFIX = "label:";
/** Between a label and the card it stands on. */
const GAP = 10;
/** Until it is drawn. */
const FIRST_SIZE = { w: 200, h: 36 };
const NONE: Labels = {};
/** Labels whose cards are all closed come back with them, but not for ever. */
const KEPT = 60;

export const isLabel = (id: string) => id.startsWith(PREFIX);
export const labelsOf = (canvas: Pick<StoredCanvas, "labels">): Labels => canvas.labels ?? NONE;
const labelsNow = () => labelsOf(useFreeCanvas.getState());

/** The label being written, and how large each is drawn, in canvas pixels. */
export const useLabels = create<{
  readonly writing: string | null;
  readonly sizes: Readonly<Record<string, Pick<Rect, "w" | "h">>>;
}>(() => ({ writing: null, sizes: {} }));

/** A label is kept by its lower left corner, so it grows away from the card it stands on. */
export function labelBox(id: string, { x, y }: Point, sizes = useLabels.getState().sizes): Rect {
  const { w, h } = sizes[id] ?? FIRST_SIZE;
  return { x, y: y - h, w, h };
}

/** Labels on their own, and those with a line to a card that is here. */
export const labelsWith = (labels: Labels, isHere: (card: string) => boolean): Labels =>
  Object.fromEntries(
    Object.entries(labels).filter(([, { to }]) => to.length === 0 || to.some(isHere)),
  );

/** Right over a card, or over the label that is there already. */
function overCard({ x, y, w, h }: Rect): Point {
  const labels = Object.entries(labelsNow()).map(([id, label]) => labelBox(id, label));
  const size = { width: FIRST_SIZE.w, height: FIRST_SIZE.h };
  const box = placeBeside(size, { x, y: y + GAP, w, h }, "top", labels);
  return { x: box.x, y: box.y + box.h };
}

/** Writes a new label over a card, at a point, or in the nearest free spot. */
export function addLabel(
  spot: { readonly card: string } | { readonly at: Point | null },
  taken: ReadonlyArray<Rect>,
  within: Rect,
  area: Size,
): void {
  const { boxes, view } = useFreeCanvas.getState();
  const card = "card" in spot ? boxes[spot.card] : undefined;
  const free = () => {
    const box = freePlace({ width: FIRST_SIZE.w, height: FIRST_SIZE.h }, taken, within);
    return { x: box.x, y: box.y + box.h };
  };
  const at = card ? overCard(card) : (("at" in spot ? spot.at : null) ?? free());
  const id = `${PREFIX}${randomUUID()}`;
  const label: Label = { x: at.x, y: at.y, text: "", to: "card" in spot ? [spot.card] : [] };
  setFreeCanvas({
    labels: Object.fromEntries([...Object.entries(labelsNow()), [id, label]].slice(-KEPT)),
    view: revealBox(view, labelBox(id, label), area),
  });
  useLabels.setState({ writing: id });
}

function changeLabel(id: string, change: Partial<Label>): void {
  const label = labelsNow()[id];
  if (label) setFreeCanvas({ labels: { ...labelsNow(), [id]: { ...label, ...change } } });
}

/** Returns what was taken away. */
export function dropLabels(ids: ReadonlyArray<string>): Labels {
  const labels = Object.entries(labelsNow());
  const dropped = labels.filter(([id]) => ids.includes(id));
  if (dropped.length > 0)
    setFreeCanvas({ labels: Object.fromEntries(labels.filter(([id]) => !ids.includes(id))) });
  return Object.fromEntries(dropped);
}
export const putLabelsBack = (labels: Labels): void =>
  setFreeCanvas({ labels: { ...labelsNow(), ...labels } });

export function finishWriting(id: string, text: string): void {
  if (useLabels.getState().writing === id) useLabels.setState({ writing: null });
  if (text.trim() === "") dropLabels([id]);
  else changeLabel(id, { text: text.trim() });
}

/** Draws a line from a label to a card, or takes away the one there is. */
export function toggleLine(id: string, card: string): void {
  const to = labelsNow()[id]?.to ?? [];
  changeLabel(id, {
    to: to.includes(card) ? to.filter((other) => other !== card) : [...to, card],
  });
}
export const dropLines = (id: string) => changeLabel(id, { to: [] });

/** Lines cards up with their labels standing on them. A label with several lines is with the first. */
export function packWithLabels(
  cards: ReadonlyArray<readonly [string, Rect]>,
  labels: Labels,
  area: Size,
): { readonly boxes: Boxes; readonly labels: Labels } {
  const here = new Set(cards.map(([id]) => id));
  const all = Object.entries(labels).map(([id, label]) => ({
    id,
    label,
    box: labelBox(id, label),
    card: label.to.find((card) => here.has(card)),
  }));
  const on = (card: string) => all.filter((label) => label.card === card);
  const roomOver = (card: string) => on(card).reduce((sum, { box }) => sum + box.h + GAP, 0);
  const loose = all.filter(({ label }) => label.to.length === 0);
  const packed = packBoxes(
    [
      ...cards.map(([id, box]) => {
        const w = Math.max(box.w, ...on(id).map((label) => label.box.w));
        return [id, { ...box, w, h: box.h + roomOver(id) }] as const;
      }),
      ...loose.map(({ id, box }) => [id, box] as const),
    ],
    MAIN_PANE,
    area,
  );
  const moved = loose.flatMap(({ id, label }) => {
    const at = packed[id];
    return at ? [[id, { ...label, x: at.x, y: at.y + at.h }] as const] : [];
  });
  const boxes = cards.flatMap(([id, box]) => {
    const at = packed[id];
    if (!at) return [];
    let { y } = at;
    for (const { id: labelId, label, box: size } of on(id)) {
      moved.push([labelId, { ...label, x: at.x, y: y + size.h }]);
      y += size.h + GAP;
    }
    return [[id, { ...box, x: at.x, y }] as const];
  });
  return {
    boxes: evenColumns(Object.fromEntries(boxes), isMediaPane),
    labels: Object.fromEntries(moved),
  };
}
