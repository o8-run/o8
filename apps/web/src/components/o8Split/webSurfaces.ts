import { create } from "zustand";

import { cutOut, overlapOf } from "./freeCanvas";
import type { Rect } from "./splitLayout";

/**
 * How a desktop web page is drawn while its card is on the open canvas. The page is not inside its
 * card: it lies over the whole window, so what is in front of the card is cut out of the page.
 */
interface WebSurface {
  readonly scale: number;
  readonly clip: string;
  /** Leaves out the round map and fades the page out with its card, which a path of rectangles can't. */
  readonly mask: string;
}
/** The air around the workspace, `--o8-float`. */
const FLOAT = 6;

const useWebSurfaces = create<Readonly<Record<string, WebSurface>>>(() => ({}));

export const useWebSurface = (tabId: string) => useWebSurfaces((surfaces) => surfaces[tabId]);

const rectOf = (element: Element): Rect => {
  const { x, y, width, height } = element.getBoundingClientRect();
  return { x, y, w: width, h: height };
};

function aroundBall(ball: Rect, page: Rect, scale: number): string | null {
  if (overlapOf(ball, page, 0) === 0) return null;
  const radius = ball.w / 2;
  const x = (ball.x + radius - page.x) / scale;
  const y = (ball.y + radius - page.y) / scale;
  const [inside, outside] = [(radius - 1) / scale, radius / scale];
  return `radial-gradient(circle at ${x}px ${y}px, transparent ${inside}px, black ${outside}px)`;
}

/** The fade o8Split.css gives a card past the canvas's left edge, in the page's own pixels. */
function fadeWith(pane: HTMLElement, page: Rect, scale: number): string | null {
  const cut = parseFloat(pane.style.getPropertyValue("--o8-cut"));
  if (document.documentElement.dataset.o8Edge !== "fade" || Number.isNaN(cut)) return null;
  const from = cut - (page.x - rectOf(pane).x) / scale;
  const soft = parseFloat(pane.style.getPropertyValue("--o8-soft"));
  const at = (part: number) => `${from + soft * part}px`;
  return `linear-gradient(90deg, transparent ${at(0)}, rgb(0 0 0 / 12%) ${at(0.25)}, rgb(0 0 0 / 50%) ${at(0.55)}, black ${at(1)})`;
}

/** Where cards show: the canvas, and under a list of glass the window's edge. */
function roomOf(area: HTMLElement): Rect {
  const room = rectOf(area);
  const { o8Edge, o8Float } = document.documentElement.dataset;
  if (o8Edge !== "glass") return room;
  const from = o8Float === undefined ? 0 : FLOAT;
  return { ...room, x: from, w: room.x + room.w - from };
}

/** Works out each page's shape again. `area` is the canvas, less a docked side panel. */
export function shapeWebSurfaces(area: HTMLElement): void {
  const canvas = area.parentElement;
  if (!canvas) return;
  const room = roomOf(area);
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
    const controls = canvas.querySelectorAll("[data-o8-chrome]:not([data-o8-chrome='round'])");
    const name = pane.querySelectorAll("[data-o8-face='name'], [data-o8-face-name]");
    const covers = [...front, ...controls, ...name].map(rectOf);
    const ball = canvas.querySelector("[data-o8-chrome='round']");
    // Half a pixel more on every side, or hairlines show where two pieces meet.
    const path = cutOut(page, room, covers)
      .map(({ x, y, w, h }) => {
        const left = ((x - page.x - 0.5) / scale).toFixed(1);
        const top = ((y - page.y - 0.5) / scale).toFixed(1);
        const right = ((x + w - page.x + 0.5) / scale).toFixed(1);
        const bottom = ((y + h - page.y + 0.5) / scale).toFixed(1);
        return `M${left} ${top}H${right}V${bottom}H${left}Z`;
      })
      .join("");
    surfaces[tabId] = {
      scale,
      clip: `path("${path || "M0 0Z"}")`,
      mask:
        [ball && aroundBall(rectOf(ball), page, scale), fadeWith(pane, page, scale)]
          .filter(Boolean)
          .join(", ") || "none",
    };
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
