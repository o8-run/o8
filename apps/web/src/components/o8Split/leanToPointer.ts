/** How far along the bar a button still leans, and by how much the one under the pointer grows. */
const REACH = 84;
const MOST = 0.14;
/** How much of the way each frame goes. */
const EASE = 0.22;

interface Item {
  readonly button: HTMLElement;
  readonly middle: number;
  scale: number;
}

/** A `ref` for a standing toolbar: its buttons grow a little, the nearer the pointer is to them. */
export function leanToPointer(bar: HTMLElement | null): (() => void) | undefined {
  if (!bar) return undefined;
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)");
  let items: Item[] = [];
  let pointer: number | null = null;
  let frame = 0;
  const step = () => {
    let moving = false;
    for (const item of items) {
      const near = pointer === null ? 0 : Math.max(0, 1 - Math.abs(pointer - item.middle) / REACH);
      const goal = 1 + MOST * near * near * (3 - 2 * near);
      const settled = Math.abs(goal - item.scale) < 0.001;
      item.scale = settled ? goal : item.scale + (goal - item.scale) * EASE;
      // Not `scale`, which the button itself uses while it is pressed.
      item.button.style.transform = item.scale === 1 ? "" : `scale(${item.scale})`;
      if (!settled) moving = true;
    }
    frame = moving ? requestAnimationFrame(step) : 0;
  };
  const start = () => {
    frame ||= requestAnimationFrame(step);
  };
  const enter = () => {
    const top = bar.getBoundingClientRect().top;
    const before = new Map(items.map((item) => [item.button, item.scale]));
    // offsetTop, because a button that still leans has a box that is not its own.
    items = [...bar.querySelectorAll("button")].map((button) => ({
      button,
      middle: top + button.offsetTop + button.offsetHeight / 2,
      scale: before.get(button) ?? 1,
    }));
  };
  const move = (event: PointerEvent) => {
    if (event.pointerType !== "mouse" || calm.matches) return;
    pointer = event.clientY;
    start();
  };
  const leave = () => {
    pointer = null;
    start();
  };
  bar.addEventListener("pointerenter", enter);
  bar.addEventListener("pointermove", move);
  bar.addEventListener("pointerleave", leave);
  return () => {
    cancelAnimationFrame(frame);
    bar.removeEventListener("pointerenter", enter);
    bar.removeEventListener("pointermove", move);
    bar.removeEventListener("pointerleave", leave);
  };
}
