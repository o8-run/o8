/** When the bar at the left edge comes out, which row is picked, and when it goes. In milliseconds. */
export const EDGE_BAR_TIMING = {
  /** The pointer stays at the edge this long before the bar comes, and on the first row. */
  rest: 110,
  /** From one row to the next once a row is picked. */
  nextRow: 60,
  /** The same while the pointer moves toward the card of the row it leaves. */
  aim: 320,
  /** After the pointer has left. */
  fold: 220,
  /** The way out, in the CSS too. */
  leave: 200,
} as const;

/** How near the left edge the pointer comes for the bar, and how near over something in use. */
export const REACH = 22;
const REACH_ON_SOMETHING = 8;
/** Smaller steps say nothing about where the pointer is going. */
const STEP = 2;

const PLAIN_ROWS = ["search", "symon", "settings"];
/** Whether resting on the row opens a card beside it. */
export const hasCard = (row: string | null) => row !== null && !PLAIN_ROWS.includes(row);

export const isInReach = (x: number, about: { readonly out: boolean; readonly over: boolean }) =>
  x <= (about.over && !about.out ? REACH_ON_SOMETHING : REACH);

export interface EdgeBarState {
  readonly phase: "closed" | "out" | "leaving";
  readonly row: string | null;
  /** The row whose card was last open. It fades from there when a row without a card is picked. */
  readonly card: string | null;
}

export interface EdgePointer {
  readonly x: number;
  readonly y: number;
  /** A button is down: something is dragged or selected. */
  readonly held: boolean;
  readonly at: "away" | "edge" | "bar" | "card";
  readonly row: string | null;
}

const CLOSED: EdgeBarState = { phase: "closed", row: null, card: null };

export function createEdgeBar() {
  type Timer = ReturnType<typeof setTimeout> | undefined;
  let state = CLOSED;
  const listeners = new Set<() => void>();
  let opening: Timer;
  let folding: Timer;
  let leaving: Timer;
  let turning: { readonly row: string; readonly aimed: boolean; readonly timer: Timer } | undefined;
  /** After a press or a close the pointer goes away first, so the bar never comes back by itself. */
  let spent = false;
  /** Brought out by the keyboard, the bar stays until the pointer has been on it. */
  let visited = false;
  let typing = false;
  let last: { readonly x: number; readonly y: number } | null = null;
  let aiming = false;

  const set = (next: EdgeBarState) => {
    state = next;
    for (const listener of listeners) listener();
  };
  const stopOpening = () => {
    clearTimeout(opening);
    opening = undefined;
  };
  const stay = () => {
    clearTimeout(folding);
    folding = undefined;
  };
  const stopTurning = () => {
    clearTimeout(turning?.timer);
    turning = undefined;
  };
  const stopAll = () => {
    stopOpening();
    stay();
    stopTurning();
    clearTimeout(leaving);
  };

  const pick = (row: string) => {
    stopTurning();
    set({ ...state, row, card: hasCard(row) ? row : state.card });
  };
  const open = () => {
    if (state.phase === "out") return;
    stopAll();
    set({ ...CLOSED, phase: "out" });
  };
  const close = () => {
    stopOpening();
    if (state.phase !== "out") return;
    stopAll();
    spent = true;
    visited = false;
    typing = false;
    aiming = false;
    last = null;
    set({ ...state, phase: "leaving" });
    leaving = setTimeout(() => set(CLOSED), EDGE_BAR_TIMING.leave);
  };
  const leave = () => {
    stopOpening();
    stopTurning();
    if (state.phase === "out" && visited && !typing)
      folding ??= setTimeout(close, EDGE_BAR_TIMING.fold);
  };
  const follow = ({ x, y }: EdgePointer) => {
    if (last !== null && Math.abs(x - last.x) + Math.abs(y - last.y) <= STEP) return;
    aiming = last !== null && x - last.x > Math.abs(y - last.y) * 0.4;
    last = { x, y };
  };
  const turnTo = (row: string | null) => {
    if (row === null || row === state.row) return stopTurning();
    const aimed = aiming && hasCard(state.row);
    if (turning?.row === row && (aimed || !turning.aimed)) return;
    stopTurning();
    const wait = aimed
      ? EDGE_BAR_TIMING.aim
      : state.row === null
        ? EDGE_BAR_TIMING.rest
        : EDGE_BAR_TIMING.nextRow;
    turning = { row, aimed, timer: setTimeout(() => pick(row), wait) };
  };

  return {
    state: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** Every move of the pointer. */
    point: (pointer: EdgePointer) => {
      if (state.phase !== "out") {
        if (pointer.held) spent = true;
        else if (pointer.at === "away") spent = false;
        if (pointer.at !== "edge" || spent) return stopOpening();
        opening ??= setTimeout(() => {
          visited = true;
          open();
        }, EDGE_BAR_TIMING.rest);
        return;
      }
      follow(pointer);
      if (pointer.held) return;
      if (pointer.at === "away") return leave();
      visited = true;
      stay();
      if (typing || pointer.at !== "bar") return stopTurning();
      turnTo(pointer.row);
    },
    /** A button went down, on the bar or anywhere else. */
    press: (onBar: boolean) => {
      if (onBar) return;
      spent = true;
      close();
      stopOpening();
    },
    /** The pointer left the window. */
    leave,
    /** Somebody writes in a card, which then stays whatever the pointer does. */
    type: (on: boolean) => {
      typing = on;
      if (!on) return;
      stay();
      stopTurning();
    },
    open,
    pick,
    close,
    dispose: () => {
      stopAll();
      state = CLOSED;
    },
  };
}

export type EdgeBar = ReturnType<typeof createEdgeBar>;
