// oxlint-disable effecttsgo/global-timers, effecttsgo/global-date -- A press on a button, outside an Effect runtime.

/** How long a press has to last, for something that can't be taken back. */
export const HOLD_MS = 1000;
/** How fast the fill goes back once the press ends early. */
export const HOLD_RELEASE_MS = 200;
/** How long the tick stays when nothing takes the button away. */
export const HOLD_DONE_MS = 900;
/** A timer this late means the app stood still, so a release may still be waiting to be heard. */
const LATE_MS = 100;

export type HoldPhase = "idle" | "holding" | "done";

/** One button's hold. `useSyncExternalStore`-shaped; it lets go once nobody watches. */
export interface Hold {
  readonly getSnapshot: () => HoldPhase;
  readonly subscribe: (listener: () => void) => () => void;
  /** Runs `onHeld` once the press lasted. Whether it began: a press on top of another does not. */
  readonly start: (onHeld: () => void) => boolean;
  /** The press ended or stopped counting. After it lasted this does nothing. */
  readonly letGo: () => void;
}

export function makeHold(): Hold {
  let phase: HoldPhase = "idle";
  let timer: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<() => void>();
  const to = (next: HoldPhase) => {
    phase = next;
    for (const listener of listeners) listener();
  };
  const reset = () => {
    clearTimeout(timer);
    if (phase !== "idle") to("idle");
  };
  return {
    getSnapshot: () => phase,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) reset();
      };
    },
    start: (onHeld) => {
      if (phase !== "idle") return false;
      const finish = () => {
        timer = setTimeout(reset, HOLD_DONE_MS);
        to("done");
        onHeld();
      };
      const dueAt = Date.now() + HOLD_MS;
      timer = setTimeout(() => {
        if (Date.now() - dueAt > LATE_MS) timer = setTimeout(finish, LATE_MS);
        else finish();
      }, HOLD_MS);
      to("holding");
      return true;
    },
    letGo: () => {
      if (phase === "holding") reset();
    },
  };
}
