import { describe, expect, it, vi } from "vite-plus/test";

import { HOLD_DONE_MS, HOLD_MS, makeHold } from "./o8Hold.ts";

function heldButton() {
  vi.useFakeTimers({ now: 0 });
  const hold = makeHold();
  const onHeld = vi.fn();
  const leave = hold.subscribe(() => {});
  return { hold, onHeld, leave, [Symbol.dispose]: () => vi.useRealTimers() };
}

describe("makeHold", () => {
  it("runs once when the press lasts, however long it goes on", () => {
    using button = heldButton();
    const { hold, onHeld } = button;
    expect(hold.start(onHeld)).toBe(true);
    vi.advanceTimersByTime(HOLD_MS - 1);
    expect(hold.getSnapshot()).toBe("holding");
    expect(onHeld).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(hold.getSnapshot()).toBe("done");
    // Still down, and pressed again while the tick shows.
    expect(hold.start(onHeld)).toBe(false);
    hold.letGo();
    expect(hold.getSnapshot()).toBe("done");

    vi.advanceTimersByTime(HOLD_DONE_MS + HOLD_MS);
    expect(hold.getSnapshot()).toBe("idle");
    expect(onHeld).toHaveBeenCalledOnce();
  });

  it("does nothing when let go early, and counts the next press from zero", () => {
    using button = heldButton();
    const { hold, onHeld } = button;
    hold.start(onHeld);
    vi.advanceTimersByTime(HOLD_MS - 1);
    hold.letGo();
    expect(hold.getSnapshot()).toBe("idle");
    hold.start(onHeld);
    vi.advanceTimersByTime(HOLD_MS - 1);
    hold.letGo();
    vi.advanceTimersByTime(HOLD_MS);
    expect(onHeld).not.toHaveBeenCalled();
  });

  it("lets go when its button goes away", () => {
    using button = heldButton();
    const { hold, onHeld, leave } = button;
    hold.start(onHeld);
    leave();
    vi.advanceTimersByTime(HOLD_MS);
    expect(onHeld).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("hears a release that waited while the app stood still", () => {
    using button = heldButton();
    const { hold, onHeld } = button;
    hold.start(onHeld);
    vi.setSystemTime(5_000);
    vi.advanceTimersByTime(HOLD_MS);
    expect(onHeld).not.toHaveBeenCalled();
    hold.letGo();
    vi.advanceTimersByTime(HOLD_MS);
    expect(onHeld).not.toHaveBeenCalled();
  });
});
