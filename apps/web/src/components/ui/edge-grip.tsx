import type { PointerEvent } from "react";

/** Moves a handle's mark to the pointer. For the `onPointerMove` of the element that holds it. */
export function pointEdgeGrip(event: PointerEvent<HTMLElement>, along: "x" | "y"): void {
  const box = event.currentTarget.getBoundingClientRect();
  const at = along === "y" ? event.clientY - box.y : event.clientX - box.x;
  event.currentTarget.style.setProperty("--edge-grip-at", `${at}px`);
}

/** The mark on an edge that can be dragged, `along` which it follows the pointer. */
export function EdgeGrip({ along }: { readonly along: "x" | "y" }) {
  return <span aria-hidden data-edge-grip={along} />;
}
