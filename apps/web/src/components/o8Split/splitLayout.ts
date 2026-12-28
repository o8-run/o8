/**
 * Adapted from bb by Michael Yong and contributors (https://github.com/get-bb/bb, commit 12ebafd,
 * apps/app/src/lib/split-layout and split-drag). MIT, see THIRD_PARTY_NOTICES.md.
 */

/** The pane that follows the app's route. A side thread's pane id is its key; files and cards have their own. */
export const MAIN_PANE = "main";
export const MAX_PANES = 9;

const MIN_FRACTION = 0.15;
const EDGE_X = 0.28;
const EDGE_Y = 0.3;

interface PaneNode {
  readonly type: "pane";
  readonly id: string;
}

interface SplitNode {
  readonly type: "split";
  readonly dir: "row" | "col";
  /** Fractions of the split, one per child, adding up to 1. */
  readonly sizes: ReadonlyArray<number>;
  readonly children: ReadonlyArray<LayoutNode>;
}

export type LayoutNode = PaneNode | SplitNode;
export type SplitSide = "left" | "right" | "top" | "bottom";
export type SplitZone = SplitSide | "center";

/** Fractions of the workspace in a layout, pixels on screen. */
export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface Divider {
  /** Child indexes from the root to the split, then the child before the divider. */
  readonly path: ReadonlyArray<number>;
  readonly index: number;
  readonly dir: "row" | "col";
  /** The two children it divides, together. */
  readonly pair: Rect;
  readonly fraction: number;
}

export const MAIN_ONLY: LayoutNode = { type: "pane", id: MAIN_PANE };

const equalSizes = (count: number) => Array.from({ length: count }, () => 1 / count);

export function listPanes(node: LayoutNode): ReadonlyArray<string> {
  return node.type === "pane" ? [node.id] : node.children.flatMap(listPanes);
}

function insertPane(node: LayoutNode, target: string, side: SplitSide, id: string): LayoutNode {
  const pane: LayoutNode = { type: "pane", id };
  const first = side === "left" || side === "top";
  const dir = side === "left" || side === "right" ? "row" : "col";
  if (node.type === "pane") {
    if (node.id !== target) return node;
    return {
      type: "split",
      dir,
      sizes: [0.5, 0.5],
      children: first ? [pane, node] : [node, pane],
    };
  }
  const index = node.children.findIndex((child) => child.type === "pane" && child.id === target);
  if (node.dir === dir && index !== -1) {
    const children = node.children.toSpliced(first ? index : index + 1, 0, pane);
    return { ...node, children, sizes: equalSizes(children.length) };
  }
  return { ...node, children: node.children.map((child) => insertPane(child, target, side, id)) };
}

export function removePane(node: LayoutNode, id: string): LayoutNode | null {
  if (node.type === "pane") return node.id === id ? null : node;
  const children = node.children.flatMap((child) => removePane(child, id) ?? []);
  if (children.length === 0) return null;
  if (children.length === 1) return children[0] ?? null;
  return {
    ...node,
    children,
    sizes: children.length === node.children.length ? node.sizes : equalSizes(children.length),
  };
}

export function mapPanes(node: LayoutNode, map: (id: string) => string): LayoutNode {
  return node.type === "pane"
    ? { type: "pane", id: map(node.id) }
    : { ...node, children: node.children.map((child) => mapPanes(child, map)) };
}

/** The layout after `id` is dropped on `target`; the same layout when nothing would change. */
export function dropPane(
  root: LayoutNode,
  id: string,
  target: string,
  zone: SplitZone,
  limit = MAX_PANES,
): LayoutNode {
  if (id === target) return root;
  const panes = listPanes(root);
  if (zone === "center") {
    return mapPanes(root, (pane) => (pane === target ? id : pane === id ? target : pane));
  }
  if (!panes.includes(id)) {
    return panes.length >= limit ? root : insertPane(root, target, zone, id);
  }
  const rest = removePane(root, id);
  return rest === null ? root : insertPane(rest, target, zone, id);
}

/**
 * Where a pane nobody placed opens: right of the main one, then by halving the largest of the
 * others, so the chat keeps its room. `aspect` is the workspace's width over its height.
 */
export function freeSpot(
  root: LayoutNode,
  aspect: number,
): { readonly beside: string; readonly side: SplitSide } {
  const others = [...measureLayout(root).panes].filter(([id]) => id !== MAIN_PANE);
  const [first, ...rest] = others;
  if (!first) return { beside: MAIN_PANE, side: "right" };
  const [beside, rect] = rest.reduce(
    (largest, pane) =>
      pane[1].w * pane[1].h > largest[1].w * largest[1].h + 0.001 ? pane : largest,
    first,
  );
  return { beside, side: rect.w * aspect > rect.h ? "right" : "bottom" };
}

const splitEvenly = (dir: "row" | "col", children: ReadonlyArray<LayoutNode>): LayoutNode =>
  children.length === 1 && children[0]
    ? children[0]
    : { type: "split", dir, sizes: equalSizes(children.length), children };

/** The same panes in even rows: the main one at full height on the left, the others beside it. */
export function tidyLayout(root: LayoutNode): LayoutNode {
  const others = listPanes(root).filter((id) => id !== MAIN_PANE);
  if (others.length === 0) return MAIN_ONLY;
  const columns = others.length <= 3 ? 1 : Math.max(2, Math.ceil(others.length / 4));
  const rows: Array<LayoutNode> = [];
  for (let at = 0; at < others.length; at += columns) {
    rows.push(
      splitEvenly(
        "row",
        others.slice(at, at + columns).map((id) => ({ type: "pane", id })),
      ),
    );
  }
  const main = columns === 1 ? 0.5 : 0.4;
  return {
    type: "split",
    dir: "row",
    sizes: [main, 1 - main],
    children: [MAIN_ONLY, splitEvenly("col", rows)],
  };
}

function visit(
  node: LayoutNode,
  rect: Rect,
  path: ReadonlyArray<number>,
  onPane: (id: string, rect: Rect) => void,
  onDivider: (divider: Divider) => void,
): void {
  if (node.type === "pane") return onPane(node.id, rect);
  const row = node.dir === "row";
  let offset = 0;
  node.children.forEach((child, index) => {
    const size = node.sizes[index] ?? 0;
    const next = node.sizes[index + 1];
    const at = (length: number): Rect =>
      row
        ? { ...rect, x: rect.x + rect.w * offset, w: rect.w * length }
        : { ...rect, y: rect.y + rect.h * offset, h: rect.h * length };
    visit(child, at(size), [...path, index], onPane, onDivider);
    if (next !== undefined) {
      const pair = at(size + next);
      onDivider({ path, index, dir: node.dir, pair, fraction: size / (size + next) });
    }
    offset += size;
  });
}

export function measureLayout(root: LayoutNode): {
  readonly panes: ReadonlyMap<string, Rect>;
  readonly dividers: ReadonlyArray<Divider>;
} {
  const panes = new Map<string, Rect>();
  const dividers: Array<Divider> = [];
  visit(
    root,
    { x: 0, y: 0, w: 1, h: 1 },
    [],
    (id, rect) => panes.set(id, rect),
    (divider) => dividers.push(divider),
  );
  return { panes, dividers };
}

export function resizeSplit(
  node: LayoutNode,
  path: ReadonlyArray<number>,
  index: number,
  fraction: number,
): LayoutNode {
  if (node.type === "pane") return node;
  const [step, ...rest] = path;
  if (step !== undefined) {
    return {
      ...node,
      children: node.children.map((child, at) =>
        at === step ? resizeSplit(child, rest, index, fraction) : child,
      ),
    };
  }
  const pair = (node.sizes[index] ?? 0) + (node.sizes[index + 1] ?? 0);
  const clamped = Math.min(1 - MIN_FRACTION, Math.max(MIN_FRACTION, fraction));
  return {
    ...node,
    sizes: node.sizes.map((size, at) =>
      at === index ? pair * clamped : at === index + 1 ? pair * (1 - clamped) : size,
    ),
  };
}

/** Gives a pane a share of the workspace, taken from or given to the one beside it. */
export function resizePane(
  root: LayoutNode,
  id: string,
  dir: "row" | "col",
  share: number,
): LayoutNode {
  let node = root;
  const path: Array<number> = [];
  let split: { readonly path: ReadonlyArray<number>; readonly at: number } | null = null;
  while (node.type === "split") {
    const at = node.children.findIndex((child) => listPanes(child).includes(id));
    const next = node.children[at];
    if (!next) return root;
    if (node.dir === dir) split = { path: [...path], at };
    path.push(at);
    node = next;
  }
  const found = split;
  if (found === null) return root;
  const beside = measureLayout(root).dividers.filter(
    (divider) => divider.path.join() === found.path.join(),
  );
  const after = beside.find((divider) => divider.index === found.at);
  const divider = after ?? beside.find((divider) => divider.index === found.at - 1);
  if (!divider) return root;
  const part = share / (dir === "row" ? divider.pair.w : divider.pair.h);
  return resizeSplit(root, divider.path, divider.index, after ? part : 1 - part);
}

/** Which edge of `rect` a point is nearest to, or its center. */
export function pickZone(
  rect: Rect,
  x: number,
  y: number,
  edge: { readonly x: number; readonly y: number } = { x: EDGE_X, y: EDGE_Y },
): SplitZone {
  const px = rect.w > 0 ? (x - rect.x) / rect.w : 0.5;
  const py = rect.h > 0 ? (y - rect.y) / rect.h : 0.5;
  if (px < edge.x) return "left";
  if (px > 1 - edge.x) return "right";
  if (py < edge.y) return "top";
  if (py > 1 - edge.y) return "bottom";
  return "center";
}

/** The edge of `rect` nearest to a point, for a pane that has nothing to drop onto. */
export function nearestSide(rect: Rect, x: number, y: number): SplitSide {
  const px = rect.w > 0 ? (x - rect.x) / rect.w : 0.5;
  const py = rect.h > 0 ? (y - rect.y) / rect.h : 0.5;
  const sides: ReadonlyArray<readonly [SplitSide, number]> = [
    ["left", px],
    ["right", 1 - px],
    ["top", py],
    ["bottom", 1 - py],
  ];
  return sides.reduce((near, side) => (side[1] < near[1] ? side : near))[0];
}

export function containsPoint(rect: Rect, x: number, y: number): boolean {
  return x >= rect.x && x < rect.x + rect.w && y >= rect.y && y < rect.y + rect.h;
}
