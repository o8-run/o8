import { type DragStartEvent, useDndMonitor } from "@dnd-kit/core";
import { createContext, use, useEffect, useEffectEvent, useState } from "react";

import type { RightPanelSurface } from "../../rightPanelStore";
import type { PaneSpot } from "./canvasCardActions";
import type { Point } from "./freeCanvas";
import { containsPoint } from "./splitLayout";

/** The canvas around a side panel, for a tab held over it. */
export interface TabDrop {
  readonly onMove: (point: Point, kind: string) => void;
  /** Where the tab was let go, or null when that is not on the canvas. */
  readonly onDrop: () => PaneSpot | null;
  readonly onCancel: () => void;
}
export const TabDropContext = createContext<TabDrop | null>(null);

export interface CanvasMove {
  readonly takes: (surface: RightPanelSurface) => boolean;
  readonly take: (surface: RightPanelSurface, spot?: PaneSpot | null) => void;
}

/** The cards that go by another name than their tab. */
const CARD_KINDS: Readonly<Record<string, string>> = {
  preview: "web",
  file: "files",
  diff: "changes",
};

interface Held {
  readonly surfaces: ReadonlyArray<RightPanelSurface>;
  readonly panel: Element | null;
}

/** Lets a side panel tab be pulled out onto the canvas. Goes inside the tabs' own drag context. */
export function O8TabPull(props: {
  readonly canvas: CanvasMove;
  readonly surfaces: ReadonlyArray<RightPanelSurface>;
  readonly selectedIds: ReadonlyArray<string>;
}) {
  const { canvas, surfaces, selectedIds } = props;
  const drop = use(TabDropContext);
  const [held, setHeld] = useState<Held | null>(null);

  const follow = useEffectEvent((event: PointerEvent) => {
    const first = held?.surfaces[0];
    if (!drop || !first) return;
    const { x, y } = event;
    const panel = held.panel?.getBoundingClientRect();
    // Over its own panel a tab only changes places with the others.
    if (panel && containsPoint({ x: panel.x, y: panel.y, w: panel.width, h: panel.height }, x, y))
      drop.onCancel();
    else drop.onMove({ x, y }, CARD_KINDS[first.kind] ?? first.kind);
  });
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- follows the pointer itself, as the tabs' own drag only reports how far along the strip it went
  useEffect(() => {
    if (held === null) return;
    const listener = (event: PointerEvent) => follow(event);
    window.addEventListener("pointermove", listener);
    return () => window.removeEventListener("pointermove", listener);
  }, [held]);

  useDndMonitor({
    onDragStart: ({ active, activatorEvent }: DragStartEvent) => {
      const id = String(active.id);
      const moving = selectedIds.includes(id) ? selectedIds : [id];
      const taken = surfaces.filter(
        (surface) => moving.includes(surface.id) && canvas.takes(surface),
      );
      if (taken.length === 0) return;
      const target = activatorEvent.target as Element | null;
      setHeld({ surfaces: taken, panel: target?.closest("[data-preview-panel-mode]") ?? null });
    },
    onDragEnd: () => {
      if (held === null) return;
      setHeld(null);
      const spot = drop?.onDrop() ?? null;
      if (spot === null) return;
      held.surfaces.forEach((surface, index) => canvas.take(surface, index === 0 ? spot : null));
    },
    onDragCancel: () => {
      setHeld(null);
      drop?.onCancel();
    },
  });
  return null;
}
