import type { ScopedThreadRef } from "@oper8/contracts/environment";

import { browserMiniPlayerSource, usePreviewMiniPlayerStore } from "~/previewMiniPlayerStore";
import { showPage } from "~/components/o8Split/canvasCardActions";
import { readThreadPreviewState, whenPreviewTabKnown } from "~/previewStateStore";
import { startPanelOpen } from "~/rightPanelStore";

export function showPreviewPopup(
  threadRef: ScopedThreadRef,
  popupTabId: string,
  from: "panel" | "floating",
): void {
  const openPanel = startPanelOpen();
  whenPreviewTabKnown(threadRef, popupTabId, () => {
    if (from === "floating") {
      usePreviewMiniPlayerStore.getState().open(threadRef, browserMiniPlayerSource(popupTabId));
    } else {
      const openerTabId = readThreadPreviewState(threadRef).sessions[popupTabId]?.openerTabId;
      openPanel(() => showPage(threadRef, popupTabId, openerTabId ?? null, "beside"));
    }
  });
}
