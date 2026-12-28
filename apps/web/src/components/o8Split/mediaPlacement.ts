import { mediaAspect } from "./canvasMedia";
import { type FitMedia, fitPane } from "./paneFit";
import type { LayoutNode } from "./splitLayout";
import { setSplitLayout } from "./splitLayoutStore";

/** What O8MediaPane keeps beside its photo, and under it; its header, above, varies in height. */
const MEDIA_MARGIN = 8;

/** The panes' area in this window, which the workspace marks. */
const canvasArea = () => document.querySelector<HTMLElement>("[data-o8-canvas-area]");

export function canvasSize() {
  const area = canvasArea();
  return { width: area?.clientWidth ?? 1200, height: area?.clientHeight ?? 800 };
}

export function canvasAspect(): number {
  const area = canvasArea();
  return area && area.clientHeight > 0 ? area.clientWidth / area.clientHeight : 1.6;
}

export function fitMedia(): FitMedia | null {
  const area = canvasArea();
  if (!area) return null;
  const header = area.parentElement?.querySelector<HTMLElement>("[data-o8-pane] header");
  return {
    area: {
      width: area.clientWidth,
      height: area.clientHeight,
      padX: 2 * MEDIA_MARGIN,
      padY: MEDIA_MARGIN + (header?.offsetHeight ?? 0),
    },
    aspectOf: mediaAspect,
  };
}

/** Saves a layout in which a photo or video has just been given a pane, fitted to its shape. */
export function placeMedia(root: LayoutNode, id: string): void {
  const media = fitMedia();
  setSplitLayout(media ? fitPane(root, id, media) : root);
}
