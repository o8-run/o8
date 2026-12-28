import { create } from "zustand";

import { cutOut } from "./freeCanvas";
import type { Rect } from "./splitLayout";

/**
 * How a desktop web page is drawn while its card is on the open canvas. The page is not inside its
 * card: it lies over the whole window, so what is in front of the card is cut out of the page.
 */
interface WebSurface {
  readonly scale: number;
  readonly clip: string;
}
const useWebSurfaces = create<Readonly<Record<string, WebSurface>>>(() => ({}));

export const useWebSurface = (tabId: string) => useWebSurfaces((surfaces) => surfaces[tabId]);

const rectOf = (element: Element): Rect => {
  const { x, y, width, height } = element.getBoundingClientRect();
  return { x, y, w: width, h: height };
};

/** Works out each page's shape again. `area` is the canvas, less a docked side panel. */
export function shapeWebSurfaces(area: HTMLElement): void {
  const canvas = area.parentElement;
  if (!canvas) return;
  const depth = (pane: Element) => Number(getComputedStyle(pane).zIndex) || 0;
  const panes = [...canvas.querySelectorAll<HTMLElement>(":scope > [data-o8-pane]:not([inert])")];
  const surfaces: Record<string, WebSurface> = {};
  for (const pane of panes) {
    const tabId = pane.querySelector<HTMLElement>("[data-o8-web-card]")?.dataset.o8WebCard;
    const slot = pane.querySelector("[data-browser-surface-slot]");
    if (tabId === undefined || !slot) continue;
    const page = rectOf(slot);
    const scale = Number(pane.style.getPropertyValue("--o8-zoom")) || 1;
    const front = panes
      .filter((other) => other !== pane && depth(other) > depth(pane))
      .map((other) => other.querySelector("[data-o8-grips]") ?? other);
    const covers = [...front, ...canvas.querySelectorAll("[data-o8-chrome]")].map(rectOf);
    // Half a pixel more on every side, or hairlines show where two pieces meet.
    const path = cutOut(page, rectOf(area), covers)
      .map(({ x, y, w, h }) => {
        const left = ((x - page.x - 0.5) / scale).toFixed(1);
        const top = ((y - page.y - 0.5) / scale).toFixed(1);
        const right = ((x + w - page.x + 0.5) / scale).toFixed(1);
        const bottom = ((y + h - page.y + 0.5) / scale).toFixed(1);
        return `M${left} ${top}H${right}V${bottom}H${left}Z`;
      })
      .join("");
    surfaces[tabId] = { scale, clip: `path("${path || "M0 0Z"}")` };
  }
  useWebSurfaces.setState(surfaces, true);
}

export const releaseWebSurfaces = () => useWebSurfaces.setState({}, true);

/**
 * A desktop page takes the mouse from whatever is dragged across it, which ends the drag. While
 * something in the app itself is held, pages let the mouse through.
 */
export function letDragsCrossPages(): () => void {
  const hold = (event: Event) => {
    // Every field that loses focus sends one too.
    if (event.type === "blur" && event.target !== window) return;
    document
      .querySelector("[data-electron-browser-host]")
      ?.toggleAttribute("data-o8-held", event.type === "pointerdown");
  };
  const events = ["pointerdown", "pointerup", "pointercancel", "blur"] as const;
  for (const type of events) window.addEventListener(type, hold, true);
  return () => {
    for (const type of events) window.removeEventListener(type, hold, true);
  };
}
