import { type Divider, type LayoutNode, measureLayout, resizeSplit } from "./splitLayout";

/** The least a chat keeps beside a photo, in pixels, while the workspace has room for it. */
const CHAT_MIN = { row: 420, col: 300 } as const;
const MOST = 0.6;
const SNAP_PX = 14;
const QUARTER_PX = 10;

export interface FitMedia {
  /** The workspace in pixels, and what a pane keeps around its photo: margins, and its header. */
  readonly area: {
    readonly width: number;
    readonly height: number;
    readonly padX: number;
    readonly padY: number;
  };
  /** A photo's width over height; undefined for a chat. */
  readonly aspectOf: (id: string) => number | undefined;
}

const paneAt = (root: LayoutNode, path: ReadonlyArray<number>, index: number) => {
  let node: LayoutNode | undefined = root;
  for (const step of [...path, index])
    node = node?.type === "split" ? node.children[step] : undefined;
  return node?.type === "pane" ? node.id : undefined;
};

/** Where a divider sits when the photo on one side of it fills its pane; null between two chats. */
export function fitFraction(root: LayoutNode, divider: Divider, media: FitMedia): number | null {
  const { area } = media;
  const row = divider.dir === "row";
  const total = row ? divider.pair.w * area.width : divider.pair.h * area.height;
  const wanted = (id: string | undefined) => {
    const aspect = id === undefined ? undefined : media.aspectOf(id);
    if (aspect === undefined) return null;
    return row
      ? (divider.pair.h * area.height - area.padY) * aspect + area.padX
      : (divider.pair.w * area.width - area.padX) / aspect + area.padY;
  };
  const before = wanted(paneAt(root, divider.path, divider.index));
  const after = wanted(paneAt(root, divider.path, divider.index + 1));
  if (before !== null && after !== null) return before / (before + after);
  const size = before ?? after;
  if (size === null || total <= 0) return null;
  const share = Math.min(size / total, MOST, Math.max(0.15, 1 - CHAT_MIN[divider.dir] / total));
  return before === null ? 1 - share : share;
}

/** Gives a photo's pane the photo's own shape, and the room it does not need back to the chats. */
export function fitPane(root: LayoutNode, id: string, media: FitMedia): LayoutNode {
  const beside = measureLayout(root).dividers.find(
    ({ path, index }) => paneAt(root, path, index) === id || paneAt(root, path, index + 1) === id,
  );
  const fraction = beside ? fitFraction(root, beside, media) : null;
  return beside && fraction !== null
    ? resizeSplit(root, beside.path, beside.index, fraction)
    : root;
}

/** Holds a dragged divider at a quarter, half or three quarters while the pointer is close by. */
export function catchQuarter(fraction: number, length: number): number {
  const quarter = Math.min(3, Math.max(1, Math.round(fraction * 4))) / 4;
  return Math.abs(quarter - fraction) * length <= QUARTER_PX ? quarter : fraction;
}

/** Pulls a dragged divider onto the photo's own edge once it is close. */
export function snapFraction(
  root: LayoutNode,
  divider: Divider,
  fraction: number,
  media: FitMedia,
): number {
  const fit = fitFraction(root, divider, media);
  const { area } = media;
  const total = divider.dir === "row" ? divider.pair.w * area.width : divider.pair.h * area.height;
  return fit !== null && Math.abs(fit - fraction) * total <= SNAP_PX ? fit : fraction;
}
