import { HOLD_DONE_MS, HOLD_MS } from "@oper8/client-runtime/state/o8-hold";
import { vi } from "vite-plus/test";

import { act, fakeTimers } from "./render";

/** A finger or mouse event; `userEvent` can only press and let go at once. */
export const point = (type: string, on: EventTarget, init: PointerEventInit = {}) =>
  act(() => {
    on.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        isPrimary: true,
        pointerId: 1,
        width: 20,
        height: 20,
        pressure: 0.5,
        ...init,
      }),
    );
  });

/** Presses a hold button until it acts, and waits for it to rest again. */
export async function holdDown(button: Element) {
  using _timers = fakeTimers();
  await point("pointerdown", button);
  await act(() => void vi.advanceTimersByTime(HOLD_MS));
  await point("pointerup", button);
  await act(() => void vi.advanceTimersByTime(HOLD_DONE_MS));
}
