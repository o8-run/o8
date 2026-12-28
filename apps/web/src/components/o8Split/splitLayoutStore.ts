import * as Schema from "effect/Schema";
import { create } from "zustand";

import { MAIN_ONLY, MAIN_PANE, type LayoutNode, listPanes } from "./splitLayout";

const STORAGE_KEY = "o8:split-layout:v1";

export const StoredNode: Schema.Codec<LayoutNode> = Schema.Union([
  Schema.Struct({ type: Schema.Literal("pane"), id: Schema.String }),
  Schema.Struct({
    type: Schema.Literal("split"),
    dir: Schema.Literals(["row", "col"]),
    sizes: Schema.Array(Schema.Finite),
    children: Schema.Array(Schema.suspend((): Schema.Codec<LayoutNode> => StoredNode)),
  }),
]);
const decodeStored = Schema.decodeUnknownSync(Schema.fromJsonString(StoredNode));

export function isUsableLayout(root: LayoutNode): boolean {
  const panes = listPanes(root);
  return panes.includes(MAIN_PANE) && new Set(panes).size === panes.length;
}

function readStored(): LayoutNode {
  try {
    const root = decodeStored(window.localStorage.getItem(STORAGE_KEY) ?? "");
    return isUsableLayout(root) ? root : MAIN_ONLY;
  } catch {
    return MAIN_ONLY;
  }
}

/** The main window's panes. The main pane follows the route; the others stay on their thread. */
export const useSplitLayoutStore = create<{
  readonly root: LayoutNode;
  /** The pane shown over all the others, until the layout next changes. */
  readonly expanded: string | null;
}>(() => ({ root: readStored(), expanded: null }));

export const expandPane = (expanded: string | null) => useSplitLayoutStore.setState({ expanded });

export const togglePaneExpanded = (id: string) =>
  expandPane(useSplitLayoutStore.getState().expanded === id ? null : id);

export function setSplitLayout(root: LayoutNode): void {
  useSplitLayoutStore.setState({ root, expanded: null });
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(root));
  } catch {
    // A full or blocked storage keeps the layout for this session only.
  }
}

export function isThreadInSplit(threadKey: string): boolean {
  return listPanes(useSplitLayoutStore.getState().root).includes(threadKey);
}
