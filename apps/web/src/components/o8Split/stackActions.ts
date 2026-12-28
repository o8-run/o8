import { mediaAspect, mediaItem } from "./canvasMedia";
import { placePane } from "./canvasCardActions";
import { withAspect } from "./freeCanvas";
import { addCard } from "./freeCanvasActions";
import { setFreeCanvas, useFreeCanvas } from "./freeCanvasStore";
import { itemsOf, setItems } from "./mediaStacks";
import { MAIN_ONLY, removePane } from "./splitLayout";
import { setSplitLayout, useSplitLayoutStore } from "./splitLayoutStore";

/** Gives a loose stack the shape of the photo on top, as large as it was. */
function shapeToTop(id: string): void {
  const { boxes } = useFreeCanvas.getState();
  const box = boxes[id];
  const aspect = mediaAspect(id);
  if (box && aspect !== undefined)
    setFreeCanvas({ boxes: { ...boxes, [id]: withAspect(box, aspect) } });
}

/** Lays a pane's photos on top of another pane's. */
export function stackPanes(id: string, onto: string): void {
  const items = [...itemsOf(id), ...itemsOf(onto)];
  setItems(id, []);
  setItems(onto, items);
  setSplitLayout(removePane(useSplitLayoutStore.getState().root, id) ?? MAIN_ONLY);
  shapeToTop(onto);
}

export function bringToTop(id: string, item: string): void {
  const items = itemsOf(id);
  const at = items.indexOf(item);
  if (at <= 0) return;
  setItems(id, [...items.slice(at), ...items.slice(0, at)]);
  shapeToTop(id);
}

export function turnStack(id: string, direction: 1 | -1): void {
  const next = itemsOf(id).at(direction);
  if (next !== undefined) bringToTop(id, next);
}

/** Gives every photo of a stack its own pane again, in rows, for as many as there is room. */
export function spreadStack(id: string): void {
  const others = itemsOf(id).filter((item) => item !== id);
  const columns = Math.ceil(Math.sqrt(others.length + 1));
  const { free, boxes } = useFreeCanvas.getState();
  const box = boxes[id];
  let last = id;
  let row = id;
  for (const [index, item] of others.entries()) {
    const starts = (index + 1) % columns === 0;
    const spot = { id: starts ? row : last, side: starts ? "bottom" : "right" } as const;
    const aspect = mediaItem(item)?.aspect;
    const shape = box && aspect !== undefined ? withAspect(box, aspect) : null;
    const placed = free
      ? addCard(item, {
          beside: spot,
          ...(shape ? { size: { width: shape.w, height: shape.h } } : {}),
        })
      : placePane(item, { beside: spot.id, side: spot.side });
    if (!placed) break;
    setItems(
      id,
      itemsOf(id).filter((other) => other !== item),
    );
    last = item;
    if (starts) row = item;
  }
  shapeToTop(id);
}
