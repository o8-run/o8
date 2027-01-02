import { create } from "zustand";

import type { Size } from "./freeCanvas";
import { type StoredCanvas, useFreeCanvas } from "./freeCanvasStore";
import type { Rect } from "./splitLayout";

/**
 * What a card has room to show, by its size on the screen: everything, its text, its last line, or
 * its name. Being dragged small and being zoomed away from come to the same.
 */
const ROOMS = ["all", "text", "line", "name"] as const;
type Room = (typeof ROOMS)[number];
/** The least each room takes, in screen pixels. A name fits in anything. */
const LEAST_ROOM: Readonly<Record<Exclude<Room, "name">, Size>> = {
  all: { width: 320, height: 260 },
  text: { width: 200, height: 190 },
  line: { width: 110, height: 96 },
};
/** Further out than this, what is in a card is too small to read, however large the card is. */
export const NEAR = 0.65;
/** A card grows back a little later than it shrank, so one at a limit keeps its step. */
const MARGIN = 1.06;

export function roomFor(box: Pick<Rect, "w" | "h">, zoom: number, was: Room = "all"): Room {
  const at = ROOMS.indexOf(was);
  return (
    ROOMS.find((room, index) => {
      if (room === "name") return true;
      const margin = index < at ? MARGIN : 1;
      const { width, height } = LEAST_ROOM[room];
      return box.w * zoom >= width * margin && box.h * zoom >= height * margin;
    }) ?? "name"
  );
}
export const isNear = (zoom: number, was = true) => zoom >= NEAR * (was ? 1 : MARGIN);

interface Steps {
  readonly near: boolean;
  readonly rooms: Readonly<Record<string, Room>>;
  /** The card with something typed in it and not yet sent. */
  readonly typed: string | null;
}

const isTyped = () => {
  const field = document.activeElement;
  if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)
    return field.value !== "";
  return field instanceof HTMLElement && field.isContentEditable && field.textContent !== "";
};

/** The same object unless a card changes rooms, so moving the view renders nothing here. */
function follow(steps: Steps, { boxes, view }: Pick<StoredCanvas, "boxes" | "view">): Steps {
  const near = isNear(view.zoom, steps.near);
  const ids = Object.keys(boxes);
  const rooms = Object.fromEntries(
    Object.entries(boxes).map(([id, box]) => [id, roomFor(box, view.zoom, steps.rooms[id])]),
  );
  const same =
    near === steps.near &&
    ids.length === Object.keys(steps.rooms).length &&
    ids.every((id) => rooms[id] === steps.rooms[id]);
  return same ? steps : { near, rooms, typed: isTyped() ? steps.typed : null };
}

const useCardSteps = create<Steps>(() =>
  follow({ near: true, rooms: {}, typed: null }, useFreeCanvas.getState()),
);
useFreeCanvas.subscribe((canvas) => useCardSteps.setState((steps) => follow(steps, canvas), true));

/** Told whenever a card gets the keyboard or a key. */
export function noteTyping(id: string): void {
  const typed = isTyped() ? id : null;
  if (useCardSteps.getState().typed !== typed) useCardSteps.setState({ typed });
}
/** Another window that takes the keyboard leaves the focus, and so the card, as it was. */
export function noteLeft(id: string, card: Element): void {
  if (useCardSteps.getState().typed === id && !card.contains(document.activeElement))
    useCardSteps.setState({ typed: null });
}

/**
 * `full`: everything. `bare`: without its toolbars, which take what little room it has. `live`: as it
 * is, small, under a name that can be read. `text`: its text in place of its message box and buttons.
 * `line`: name, status and the start of that text. `name`: the name alone.
 */
export type CardStep = "full" | "bare" | "live" | Exclude<Room, "all">;

/**
 * How much of itself a card shows. One in use keeps its message box at every size it can be read in,
 * and stays in view under its name further out. So does one whose picture says more than words would.
 */
export function useCardStep(id: string, pictured: boolean): CardStep {
  const whole = useFreeCanvas(({ free, cornered }) => !free || cornered === id);
  const active = useFreeCanvas(({ order, passed }) => order.at(-1) === id && passed !== id);
  const near = useCardSteps((steps) => steps.near);
  const room = useCardSteps((steps) => steps.rooms[id] ?? "all");
  const typed = useCardSteps((steps) => steps.typed === id);
  if (whole) return "full";
  if (room === "name" && !typed) return "name";
  const used = active || typed;
  if (!near && (used || pictured)) return "live";
  if (used || (near && room === "all")) return "full";
  if (pictured) return "bare";
  return room === "all" ? "text" : room;
}
