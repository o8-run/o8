import { parseScopedThreadKey } from "@oper8/client-runtime/environment";
import type { ScopedThreadRef } from "@oper8/contracts/environment";
import { useEffect } from "react";
import { create } from "zustand";

import { usePrimaryEnvironmentId } from "../../state/environments";
import { o8Symon } from "../../state/o8Symon";
import { useEnvironmentQuery } from "../../state/query";
import { placePane } from "./canvasCardActions";
import { SYMON_PANE } from "./canvasCards";
import { useFreeCanvas } from "./freeCanvasStore";
import { MAIN_PANE, listPanes } from "./splitLayout";
import { setSplitLayout, useSplitLayoutStore } from "./splitLayoutStore";

const CHAT_KEY = "o8:open-chat:v1";
const MET_KEY = "o8:symon-met:v1";
const HERE_KEY = "o8:last-here:v1";
/** Away this long, the owner wants to know what happened before going on with a chat. */
const AWAY_MS = 4 * 60 * 60 * 1000;
const NOTE_EVERY_MS = 60_000;
/** A greeting beside the chat, not half of the window. */
const CHAT_SHARE = 0.62;

const read = (key: string) => {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
};
const keep = (key: string, value: string | null) => {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    // Blocked storage only means the next window starts afresh.
  }
};

/** Until a chat has shown: from then on the home page means a new one. */
let launching = true;
export const endLaunch = () => {
  launching = false;
};

let hereAt = Number(read(HERE_KEY));
const cameBack = hereAt > 0 && Date.now() - hereAt >= AWAY_MS;
const noteHere = () => {
  const now = Date.now();
  if (now - hereAt < NOTE_EVERY_MS) return;
  hereAt = now;
  keep(HERE_KEY, String(now));
};
// A click or a key, not an open window: that may stay up all night.
for (const sign of ["pointerdown", "keydown"])
  window.addEventListener(sign, noteHere, { capture: true, passive: true });

/** Whether this launch shows the start page instead of the last chat. */
export const opensOnStartPage = (): boolean => launching && cameBack;

/** The chat that was in the middle of the canvas when the app closed. */
export const chatToReopen = (): ScopedThreadRef | null =>
  launching && !cameBack ? parseScopedThreadKey(read(CHAT_KEY) ?? "") : null;

/** A new chat keeps its own draft, so none is remembered for it. */
export function rememberOpenChat(threadKey: string | null): void {
  endLaunch();
  keep(CHAT_KEY, threadKey);
}

const useMet = create(() => ({ met: read(MET_KEY) !== null }));

function greet(): void {
  keep(MET_KEY, "1");
  useMet.setState({ met: true });
  const { root } = useSplitLayoutStore.getState();
  if (listPanes(root).length > 1) return;
  if (useFreeCanvas.getState().free) placePane(SYMON_PANE);
  else
    setSplitLayout({
      type: "split",
      dir: "row",
      sizes: [CHAT_SHARE, 1 - CHAT_SHARE],
      children: [
        { type: "pane", id: MAIN_PANE },
        { type: "pane", id: SYMON_PANE },
      ],
    });
}

/**
 * Puts Symon beside the chat the first time a bare canvas shows on a computer he has spoken on.
 * Once closed he stays closed.
 */
export function useMeetSymon(shown: boolean): void {
  const met = useMet((state) => state.met);
  const environmentId = usePrimaryEnvironmentId();
  const symon = useEnvironmentQuery(
    met || !shown || environmentId === null ? null : o8Symon.live({ environmentId, input: {} }),
  ).data;
  // The server calls him reachable until it has tried, so only his own words prove he is there.
  const here = symon?.reachable === true && symon.said !== undefined;
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- arranges the stored canvas once, when the server says he is there
  useEffect(() => {
    if (here) greet();
  }, [here]);
}
