import { create } from "zustand";

import type { Card } from "./canvasCards";
import type { Boxes, View } from "./freeCanvas";
import type { Label } from "./freeCanvasStore";
import type { LayoutNode, Rect } from "./splitLayout";

/** How many closings can be taken back, one after another. */
const KEPT = 10;

interface ClosedPane {
  readonly id: string;
  readonly card: Card | undefined;
  /** The photos and videos it held, the one on top first. */
  readonly items: ReadonlyArray<string>;
  readonly box: Rect | undefined;
}

/** Panes and labels closed together, and the layout on both sides of it. */
export interface Closing {
  readonly panes: ReadonlyArray<ClosedPane>;
  readonly labels: Readonly<Record<string, Label>>;
  /** Whether the main chat was put away with them. It never leaves the layout. */
  readonly chat: boolean;
  readonly before: LayoutNode;
  readonly after: LayoutNode;
}

/** The cards that were lined up, from where and to where, and what was on screen before. */
interface Tidy {
  readonly before: Boxes;
  readonly after: Boxes;
  readonly labelsBefore: Readonly<Record<string, Label>>;
  readonly labelsAfter: Readonly<Record<string, Label>>;
  readonly view: View;
}

/** What was closed in this window, the last one last. Nothing here outlives the window. */
export const useClosings = create<{
  readonly closings: ReadonlyArray<Closing>;
  /** Until the next key or edit, the undo key is the canvas's even in a text field. */
  readonly claimsUndo: boolean;
  /** The last tidying, and how many closings came before it. */
  readonly tidy: (Tidy & { readonly closings: number }) | null;
}>(() => ({ closings: [], claimsUndo: false, tidy: null }));

export function releaseUndo(): void {
  if (useClosings.getState().claimsUndo) useClosings.setState({ claimsUndo: false });
}

/** Returns what no longer fits. */
export function rememberClosing(closing: Closing): ReadonlyArray<Closing> {
  const closings = [...useClosings.getState().closings, closing];
  useClosings.setState({ closings: closings.slice(-KEPT), claimsUndo: true });
  return closings.slice(0, -KEPT);
}

export const rememberTidy = (tidy: Tidy): void =>
  useClosings.setState(({ closings }) => ({
    tidy: { ...tidy, closings: closings.length },
    claimsUndo: true,
  }));

/** The last tidying, unless a pane closed after it, which comes back first. */
export function takeTidy(): Tidy | null {
  const { tidy, closings } = useClosings.getState();
  if (!tidy || closings.length > tidy.closings) return null;
  useClosings.setState({ tidy: null });
  return tidy;
}

export function takeClosing(): Closing | undefined {
  const { closings } = useClosings.getState();
  useClosings.setState({ closings: closings.slice(0, -1) });
  return closings.at(-1);
}

/** A closed photo's bytes stay for as long as it can come back. */
export const canComeBack = (item: string) =>
  useClosings
    .getState()
    .closings.some(({ panes }) => panes.some(({ items }) => items.includes(item)));
