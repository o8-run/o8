import { create } from "zustand";

/** How many conversations with Symon are in view in this window. */
const useCount = create(() => 0);

/** Counts a conversation with Symon as in view until the returned function runs. */
export function countSymonOnScreen(): () => void {
  useCount.setState((count) => count + 1, true);
  return () => useCount.setState((count) => count - 1, true);
}

export const isSymonOnScreen = () =>
  useCount.getState() > 0 && document.visibilityState === "visible";
export const useSymonOnScreen = () => useCount((count) => count > 0);
