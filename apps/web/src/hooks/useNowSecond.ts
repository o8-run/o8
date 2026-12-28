import { secondTick } from "@oper8/client-runtime/clock";
import { useSyncExternalStore } from "react";

import { useOwnerWindow } from "../lib/ownerWindow";
import { visibleClock } from "../lib/visibleClock";

const neverTicks = () => () => {};

/** `active: false` reads the time without waking the component each second. */
export function useNowSecond(active = true): number {
  const clock = visibleClock(secondTick, useOwnerWindow());
  return useSyncExternalStore(
    active ? clock.subscribe : neverTicks,
    clock.getSnapshot,
    clock.getSnapshot,
  );
}
