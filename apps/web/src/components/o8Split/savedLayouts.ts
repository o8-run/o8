import * as Schema from "effect/Schema";
import { create } from "zustand";

import { randomUUID } from "../../lib/utils";
import { Card } from "./canvasCards";
import { StoredCanvas } from "./freeCanvasStore";
import { Stacks } from "./mediaStacks";
import { listPanes } from "./splitLayout";
import { StoredNode, isUsableLayout } from "./splitLayoutStore";

const STORAGE_KEY = "o8:canvas-layouts:v1";
export const LAYOUT_NAME_MAX = 60;

const SavedLayout = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  root: StoredNode,
  cards: Schema.Record(Schema.String, Card),
  canvas: StoredCanvas,
  stacks: Schema.optionalKey(Stacks),
  /** The thread in the main pane, by its key. */
  mainKey: Schema.NullOr(Schema.String),
});
export type SavedLayout = typeof SavedLayout.Type;

const decodeStored = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Array(SavedLayout)));

function readStored(): ReadonlyArray<SavedLayout> {
  try {
    const layouts = decodeStored(window.localStorage.getItem(STORAGE_KEY) ?? "[]");
    return layouts.filter(({ root }) => isUsableLayout(root));
  } catch {
    return [];
  }
}

export const useSavedLayouts = create<{ readonly layouts: ReadonlyArray<SavedLayout> }>(() => ({
  layouts: readStored(),
}));

/** Whether the dialog that saves and removes layouts is open. */
export const useLayoutsDialog = create<{ readonly open: boolean }>(() => ({ open: false }));
export const showLayoutsDialog = (open: boolean) => useLayoutsDialog.setState({ open });

const sameName = (left: string, right: string) =>
  left.trim().toLowerCase() === right.trim().toLowerCase();
export const findLayout = (name: string) =>
  useSavedLayouts.getState().layouts.find((layout) => sameName(layout.name, name));

function setLayouts(layouts: ReadonlyArray<SavedLayout>): void {
  useSavedLayouts.setState({ layouts });
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(layouts));
  } catch {
    // A full or blocked storage keeps the layouts for this session only.
  }
}

/** Keeps a layout under a name, in place of the one that had it. */
export function putLayout(layout: Omit<SavedLayout, "id">): void {
  const { layouts } = useSavedLayouts.getState();
  setLayouts([
    ...layouts.filter(({ name }) => !sameName(name, layout.name)),
    { ...layout, name: layout.name.trim(), id: randomUUID() },
  ]);
}

export function dropLayout(id: string): void {
  setLayouts(useSavedLayouts.getState().layouts.filter((layout) => layout.id !== id));
}

/** A photo's bytes stay for as long as a saved layout shows it. */
export const isInSavedLayout = (id: string) =>
  useSavedLayouts
    .getState()
    .layouts.some(
      ({ root, stacks = {} }) =>
        listPanes(root).includes(id) || Object.values(stacks).some((items) => items.includes(id)),
    );
