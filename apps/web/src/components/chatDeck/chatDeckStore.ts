import * as Schema from "effect/Schema";
import { create } from "zustand";

const STORAGE_KEY = "o8:chat-deck:v1";
/** More than the deck shows, so that chats which leave it make room for older ones. */
const REMEMBERED = 24;

const decodeStored = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Array(Schema.String)));

function readStored(): ReadonlyArray<string> {
  try {
    return decodeStored(window.localStorage.getItem(STORAGE_KEY) ?? "");
  } catch {
    return [];
  }
}

/** The chats opened in the main pane, latest first. Kept across restarts, unlike the switcher's. */
export const useChatDeckStore = create<{ readonly visits: ReadonlyArray<string> }>(() => ({
  visits: readStored(),
}));

const withVisit = (visits: ReadonlyArray<string>, key: string): ReadonlyArray<string> =>
  visits[0] === key
    ? visits
    : [key, ...visits.filter((visit) => visit !== key)].slice(0, REMEMBERED);

export function recordDeckVisit(key: string): void {
  const before = useChatDeckStore.getState().visits;
  const visits = withVisit(before, key);
  if (visits === before) return;
  useChatDeckStore.setState({ visits });
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(visits));
  } catch {
    // A full or blocked storage keeps the deck for this session only.
  }
}

interface CardSwap {
  /** The chat picked, where its card was, and the chat it replaces. */
  readonly key: string;
  readonly from: DOMRect;
  readonly left: string | null;
}

/** A pick outlives the header it was made in, which the next chat replaces. */
let swap: CardSwap | null = null;

export function beginCardSwap(next: CardSwap): void {
  swap = next;
}

export function takeCardSwap(): CardSwap | null {
  const taken = swap;
  swap = null;
  return taken;
}
