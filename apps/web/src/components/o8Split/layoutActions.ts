import {
  parseScopedThreadKey,
  scopedThreadKey,
  scopeThreadRef,
} from "@oper8/client-runtime/environment";
import type { ScopedThreadRef } from "@oper8/contracts/environment";
import { useNavigate } from "@tanstack/react-router";

import { useRightPanelStore } from "../../rightPanelStore";
import { readThreadShell } from "../../state/entities";
import { buildThreadRouteParams } from "../../threadRoutes";
import { forgetUnkept, recheckPages, removePanes, sidePanes } from "./canvasCardActions";
import { cardOf, isCardPane, isOwnPane, saveCard } from "./canvasCards";
import { isMediaPane } from "./canvasMedia";
import { setFreeCanvas, useFreeCanvas } from "./freeCanvasStore";
import { listOpensInMain } from "./listPane";
import { setStacks, stacksNow } from "./mediaStacks";
import { type SavedLayout, dropLayout, findLayout, putLayout } from "./savedLayouts";
import { MAIN_ONLY, MAIN_PANE, listPanes, removePane } from "./splitLayout";
import { setSplitLayout, useSplitLayoutStore } from "./splitLayoutStore";
import { fitToWindow } from "./windowFit";

/** The photos and videos of a layout, those in its stacks too. */
const mediaIn = ({ root, stacks = {} }: Pick<SavedLayout, "root" | "stacks">) =>
  listPanes(root).flatMap((id) => (isMediaPane(id) ? (stacks[id] ?? [id]) : []));

/** Keeps the canvas as it is now under a name, in place of the layout that had it. */
export function saveLayout(name: string, mainKey: string | null): void {
  const { root } = useSplitLayoutStore.getState();
  const { gliding: _gliding, ...canvas } = useFreeCanvas.getState();
  const replaced = findLayout(name);
  const cards = listPanes(root).flatMap((id) => {
    const card = cardOf(id);
    return card ? [[id, card] as const] : [];
  });
  putLayout({
    name,
    mainKey,
    root,
    cards: Object.fromEntries(cards),
    canvas,
    stacks: stacksNow(),
  });
  if (replaced) forgetUnkept(mediaIn(replaced));
}

export function deleteLayout(layout: SavedLayout): void {
  dropLayout(layout.id);
  forgetUnkept(mediaIn(layout));
}

/** Threads can be deleted, and the open one may be beside itself, after a layout is saved. */
function usableRoot(layout: SavedLayout, mainKey: string | null) {
  const gone = listPanes(layout.root).filter((id) => {
    if (id === MAIN_PANE || isOwnPane(id) || isMediaPane(id)) return false;
    if (id === mainKey) return true;
    const ref = isCardPane(id) ? layout.cards[id] : parseScopedThreadKey(id);
    return !ref || readThreadShell(scopeThreadRef(ref.environmentId, ref.threadId)) === null;
  });
  return gone.reduce((root, id) => removePane(root, id) ?? MAIN_ONLY, layout.root);
}

/** Puts a saved layout back around the thread that is open. */
function restoreLayout(layout: SavedLayout, mainKey: string | null): void {
  const root = usableRoot(layout, mainKey);
  const wanted = listPanes(root);
  const before = mediaIn({ root: useSplitLayoutStore.getState().root, stacks: stacksNow() });
  removePanes(sidePanes().filter((id) => !wanted.includes(id)));
  for (const id of wanted) {
    const card = layout.cards[id];
    // A card that is still open may have moved on to another page or file.
    if (!card || cardOf(id)) continue;
    saveCard(id, card, card.tool);
    if (card.tool.kind === "terminal")
      useRightPanelStore
        .getState()
        .closeTerminal(card, `terminal:${card.tool.terminalId}`, card.tool.terminalId);
    recheckPages(card, card.tool);
  }
  setFreeCanvas({ cornered: null, arranged: null, ...layout.canvas });
  fitToWindow();
  setStacks(layout.stacks ?? {});
  setSplitLayout(root);
  listOpensInMain();
  forgetUnkept(before);
}

/** Opens a saved layout, with the chat it was saved around. */
export function useOpenLayout() {
  const navigate = useNavigate();
  return async (layout: SavedLayout, openRef: ScopedThreadRef | null): Promise<void> => {
    const { mainKey } = layout;
    const openKey = openRef === null ? null : scopedThreadKey(openRef);
    const main = mainKey === null ? null : parseScopedThreadKey(mainKey);
    if (main === null || mainKey === openKey || readThreadShell(main) === null)
      return restoreLayout(layout, openKey);
    await navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(main) });
    restoreLayout(layout, mainKey);
  };
}
