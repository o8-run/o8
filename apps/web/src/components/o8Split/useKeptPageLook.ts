import { useEffect, useState } from "react";

import { subscribeDocumentReturn } from "../../lib/documentActivity";

const LOOK_EVERY_MS = 30_000;

/**
 * Counts the looks at a page kept open on the canvas, such as a dashboard. Its own chat already
 * says when it changed a file; another chat, a schedule or a script does not.
 */
export function useKeptPageLook(kept: boolean): number {
  const [looks, setLooks] = useState(0);
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- follows a file that changes outside this chat
  useEffect(() => {
    if (!kept) return;
    const look = () => {
      if (document.visibilityState === "visible") setLooks((count) => count + 1);
    };
    const timer = setInterval(look, LOOK_EVERY_MS);
    const unsubscribe = subscribeDocumentReturn(look);
    return () => {
      clearInterval(timer);
      unsubscribe();
    };
  }, [kept]);
  return looks;
}
