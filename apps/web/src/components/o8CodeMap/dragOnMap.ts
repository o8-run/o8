import type { PointerEvent } from "react";

const SLACK = 4;
/** Marks what a pointer is measured against: it lies straight, which a block on the map does not. */
export const DRAG_FRAME = "data-map-view";

/**
 * Follows a pointer from where it was pressed, in pixels of the card. Nothing is a drag until it
 * has moved a little, so a click stays a click.
 */
export function followPointer(
  event: PointerEvent<HTMLElement>,
  drag: {
    readonly onMove: (x: number, y: number) => void;
    /** `dropped` is false when it was called off, as by Escape or another finger. */
    readonly onEnd: (x: number, y: number, dropped: boolean) => void;
  },
): void {
  if (event.button !== 0) return;
  const held = event.currentTarget;
  const { pointerId, clientX, clientY } = event;
  const frame = held.closest<HTMLElement>(`[${DRAG_FRAME}]`) ?? held;
  const shownAt = frame.getBoundingClientRect().width / frame.offsetWidth || 1;
  let far = false;
  let [x, y] = [0, 0];
  const move = (next: globalThis.PointerEvent) => {
    if (next.pointerId !== pointerId) return;
    [x, y] = [(next.clientX - clientX) / shownAt, (next.clientY - clientY) / shownAt];
    if (!far && Math.hypot(x, y) < SLACK) return;
    if (!far) held.setPointerCapture(pointerId);
    far = true;
    drag.onMove(x, y);
  };
  const end = (dropped: boolean) => {
    const { ownerDocument } = held;
    ownerDocument.removeEventListener("pointermove", move);
    ownerDocument.removeEventListener("pointerup", up);
    ownerDocument.removeEventListener("pointercancel", cancel);
    ownerDocument.removeEventListener("keydown", key, true);
    if (!far) return;
    // The click that ends a drag is not a click on what was dragged.
    held.addEventListener("click", swallow, { capture: true, once: true });
    setTimeout(() => held.removeEventListener("click", swallow, true));
    drag.onEnd(x, y, dropped);
  };
  const up = (next: globalThis.PointerEvent) => {
    if (next.pointerId === pointerId) end(true);
  };
  const cancel = () => end(false);
  const key = (next: KeyboardEvent) => {
    if (next.key !== "Escape" || !far) return;
    next.stopPropagation();
    next.preventDefault();
    end(false);
  };
  held.ownerDocument.addEventListener("pointermove", move);
  held.ownerDocument.addEventListener("pointerup", up);
  held.ownerDocument.addEventListener("pointercancel", cancel);
  held.ownerDocument.addEventListener("keydown", key, true);
}

const swallow = (event: Event) => {
  event.stopPropagation();
  event.preventDefault();
};
