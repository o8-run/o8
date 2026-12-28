import { type PointerEvent, useRef } from "react";

const DRAG_DISTANCE = 6;

export interface PaneDrag {
  readonly onMove: (point: { readonly x: number; readonly y: number }) => void;
  readonly onDrop: () => void;
  readonly onCancel: () => void;
}

/** Follows a pane held by its header or its photo. A press that never moves stays a click. */
export function usePaneDrag(drag: PaneDrag) {
  const heldRef = useRef<{ readonly x: number; readonly y: number; moved: boolean } | null>(null);
  const end = (finish: () => void) => {
    const moved = heldRef.current?.moved === true;
    heldRef.current = null;
    if (moved) finish();
  };
  return {
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      if (!event.isPrimary || event.button !== 0) return;
      if ((event.target as Element).closest("button, video")) return;
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      heldRef.current = { x: event.clientX, y: event.clientY, moved: false };
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      const held = heldRef.current;
      if (!held) return;
      if (Math.hypot(event.clientX - held.x, event.clientY - held.y) >= DRAG_DISTANCE)
        held.moved = true;
      if (held.moved) drag.onMove({ x: event.clientX, y: event.clientY });
    },
    onPointerUp: () => end(drag.onDrop),
    onPointerCancel: () => end(drag.onCancel),
  };
}
