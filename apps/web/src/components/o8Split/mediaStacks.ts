import * as Schema from "effect/Schema";
import { create } from "zustand";

import { listPanes } from "./splitLayout";
import { useSplitLayoutStore } from "./splitLayoutStore";

/** Photos and videos that share a pane, by the pane's id: the one on top first, its own among them. */
const STORAGE_KEY = "o8:canvas-stacks:v1";

export const Stacks = Schema.Record(Schema.String, Schema.Array(Schema.String));
export type Stacks = typeof Stacks.Type;

const decodeStored = Schema.decodeUnknownSync(Schema.fromJsonString(Stacks));

function readStored(): Stacks {
  try {
    const placed = new Set(listPanes(useSplitLayoutStore.getState().root));
    const stacks = decodeStored(window.localStorage.getItem(STORAGE_KEY) ?? "");
    return Object.fromEntries(
      Object.entries(stacks).filter(([id, items]) => placed.has(id) && items.length > 1),
    );
  } catch {
    return {};
  }
}

export const useStacks = create<{ readonly stacks: Stacks }>(() => ({ stacks: readStored() }));

export const stacksNow = () => useStacks.getState().stacks;
/** What a pane holds, the one on top first. */
export const itemsOf = (id: string): ReadonlyArray<string> => stacksNow()[id] ?? [id];

export function setStacks(stacks: Stacks): void {
  useStacks.setState({ stacks });
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(stacks));
  } catch {
    // A full or blocked storage keeps the stacks for this session only.
  }
}

/** A pane left with one item is no stack. */
export function setItems(id: string, items: ReadonlyArray<string>): void {
  const { [id]: _replaced, ...rest } = stacksNow();
  setStacks(items.length > 1 ? { ...rest, [id]: items } : rest);
}

/** While a loose photo is held over another one: the two of them. */
export const useStackDrop = create<{ readonly held: string | null; readonly onto: string | null }>(
  () => ({ held: null, onto: null }),
);
