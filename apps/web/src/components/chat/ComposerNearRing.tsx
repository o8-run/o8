/** How far from the message box, in pixels, its edge starts to light up. */
const REACH = 160;

function followPointer(ring: HTMLElement | null): (() => void) | undefined {
  // A thread can have a window of its own.
  const view = ring?.ownerDocument.defaultView;
  if (!ring || !view) return undefined;
  let frame = 0;
  const move = ({ clientX, clientY, pointerType }: PointerEvent) => {
    if (pointerType !== "mouse") return;
    view.cancelAnimationFrame(frame);
    frame = view.requestAnimationFrame(() => {
      const box = ring.getBoundingClientRect();
      const across = Math.max(box.left - clientX, 0, clientX - box.right);
      const down = Math.max(box.top - clientY, 0, clientY - box.bottom);
      const near = Math.max(0, 1 - Math.hypot(across, down) / REACH) ** 2;
      ring.style.setProperty("--composer-near", near.toFixed(2));
    });
  };
  view.addEventListener("pointermove", move, { passive: true });
  return () => {
    view.cancelAnimationFrame(frame);
    view.removeEventListener("pointermove", move);
  };
}

/** Lights the message box's edge as the pointer comes near, and keeps it lit while it is typed in. */
export function ComposerNearRing() {
  return (
    <span
      ref={followPointer}
      aria-hidden
      data-composer-near-ring
      className="pointer-events-none absolute inset-0 z-21 rounded-[inherit] border border-primary/55 transition-opacity duration-200 ease-out"
    />
  );
}
