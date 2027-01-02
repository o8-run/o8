import { runAtomCommand } from "@oper8/client-runtime/state/runtime";
import { scopedThreadKey } from "@oper8/client-runtime/environment";
import type { EnvironmentThreadShell } from "@oper8/client-runtime/state/models";
import type { ScopedThreadRef } from "@oper8/contracts/environment";
import { nextTerminalId } from "@oper8/shared/terminalLabels";
import { getTerminalLabel } from "@oper8/shared/terminalLabelsCopy";
import { getMessages, msg } from "gt-react";

import { requestConfirmDialog } from "../../confirmDialog";
import { confirmTerminalClose } from "../../lib/terminalCloseConfirm";
import { focusTerminal } from "../../lib/terminalFocus";
import { randomUUID } from "../../lib/utils";
import { previewNavStatus, readThreadPreviewState } from "../../previewStateStore";
import {
  type RightPanelSurface,
  useRightPanelStore,
  withPullRequestUrlHost,
} from "../../rightPanelStore";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { previewEnvironment } from "../../state/preview";
import { readThreadShell } from "../../state/entities";
import { terminalEnvironment } from "../../state/terminal";
import { knownTerminalSessionsAtom } from "../../state/terminalSessions";
import { agentControlledBrowserCloseConfirmation } from "../ChatView.logic";
import { followPreviewSessions } from "../preview/agentOpenedPreviews";
import { closePreviewSession } from "../preview/closePreviewSession";
import { openPreviewSession } from "../preview/openPreviewSession";
import { threadPullRequestPanelTarget } from "../pullRequest/pullRequestDetail.logic";
import { holdTerminalIdWhileClosing } from "../terminal/closingTerminals";
import { toastManager } from "../ui/toast";
import {
  type Card,
  type CardTool,
  REVIEWS_PANE,
  SYMON_PANE,
  cardOf,
  findCard,
  forgetCard,
  isTabOnCanvas,
  newCardPane,
  saveCard,
  setCardTool,
  useCardStore,
} from "./canvasCards";
import { forgetMedia, isMediaPane, isShownFile, newMediaPane, saveMedia } from "./canvasMedia";
import {
  type Closing,
  canComeBack,
  rememberClosing,
  takeClosing,
  useClosings,
} from "./closedPanes";
import {
  bringChatBack,
  addCard,
  goToCard,
  paneLimit,
  reveal,
  tidyFreeCanvas,
} from "./freeCanvasActions";
import { dropLabels, isLabel, putLabelsBack } from "./canvasLabels";
import type { Point } from "./freeCanvas";
import { raise, setFreeCanvas, useFreeCanvas } from "./freeCanvasStore";
import { itemsOf, setItems } from "./mediaStacks";
import { canvasAspect, placeMedia } from "./mediaPlacement";
import { isInSavedLayout } from "./savedLayouts";
import {
  type LayoutNode,
  MAIN_ONLY,
  MAIN_PANE,
  type SplitSide,
  dropPane,
  freeSpot,
  listPanes,
  removePane,
  tidyLayout,
} from "./splitLayout";
import { setSplitLayout, useSplitLayoutStore } from "./splitLayoutStore";

export interface BesidePane {
  readonly beside: string;
  readonly side: SplitSide;
}
/** Next to another pane, or on the open canvas at a point of it. */
export type PaneSpot = BesidePane | { readonly at: Point };

const currentRoot = () => useSplitLayoutStore.getState().root;
export const isCanvasFull = () => listPanes(currentRoot()).length >= paneLimit();
/** A spot whose pane has closed since is replaced by a free one. */
const settleSpot = (spot: PaneSpot | null): BesidePane =>
  spot && "beside" in spot && listPanes(currentRoot()).includes(spot.beside)
    ? spot
    : freeSpot(currentRoot(), canvasAspect());

/** Shows a pane next to another one, or in the best free spot. False when the canvas is full. */
export function placePane(id: string, spot: PaneSpot | null = null): boolean {
  if (useFreeCanvas.getState().free)
    return addCard(
      id,
      spot && "beside" in spot ? { beside: { id: spot.beside, side: spot.side } } : (spot ?? {}),
    );
  const { beside, side } = settleSpot(spot);
  const next = dropPane(currentRoot(), id, beside, side);
  if (!listPanes(next).includes(id)) return false;
  if (isMediaPane(id)) placeMedia(next, id);
  else setSplitLayout(next);
  return true;
}

/** Opens a thread to the right of the main one, for menus and the keyboard. */
export const openThreadBeside = (threadKey: string) =>
  placePane(threadKey, { beside: MAIN_PANE, side: "right" });

/** The side panel lists the pages the canvas does not, so a page that moves changes both. */
export const recheckPages = (ref: ScopedThreadRef, tool: CardTool) => {
  if (tool.kind !== "web") return;
  if (isTabOnCanvas(tool.tabId))
    useRightPanelStore.getState().closeSurface(ref, `browser:${tool.tabId}`);
  else followPreviewSessions(ref, readThreadPreviewState(ref));
};

/** Gives a tool a pane, or finds the one it has. Null when the canvas is full. */
export function openCard(
  threadRef: ScopedThreadRef,
  tool: CardTool,
  spot: PaneSpot | null = null,
): string | null {
  const open = findCard(threadRef, tool);
  if (open !== undefined && listPanes(currentRoot()).includes(open)) {
    if (useFreeCanvas.getState().free) {
      raise(open);
      reveal(open);
    }
    return open;
  }
  if (isCanvasFull()) return null;
  const id = newCardPane();
  saveCard(id, threadRef, tool);
  placePane(id, spot);
  recheckPages(threadRef, tool);
  return id;
}

/** Puts Symon on the canvas, or goes to him there, ready to write to. False when it is full. */
export function openSymon(spot: PaneSpot | null = null): boolean {
  if (listPanes(currentRoot()).includes(SYMON_PANE)) goToCard(SYMON_PANE);
  else if (!placePane(SYMON_PANE, spot)) return false;
  focusWriting(SYMON_PANE);
  return true;
}

/** Puts the reviews on the canvas, or goes to them there. False when it is full. */
export function openReviews(spot: PaneSpot | null = null): boolean {
  if (!listPanes(currentRoot()).includes(REVIEWS_PANE)) return placePane(REVIEWS_PANE, spot);
  goToCard(REVIEWS_PANE);
  return true;
}

/** Puts the caret in a pane's message box, which a chat has only a few frames after it opens. */
function focusWriting(id: string, frames = 30): void {
  requestAnimationFrame(() => {
    const box = document.querySelector<HTMLElement>(
      `[data-o8-pane="${CSS.escape(id)}"] :is(textarea, [contenteditable="true"])`,
    );
    if (box) box.focus({ preventScroll: true });
    else if (frames > 0) focusWriting(id, frames - 1);
  });
}

/** Opens a chat on the open canvas, ready to write to. False when it is full. */
export function openChatHere(id: string, spot: PaneSpot | null): boolean {
  // The main chat is always there, and only comes back to the place it had.
  if (id === MAIN_PANE && spot === null) bringChatBack();
  else if (!placePane(id, spot)) return false;
  focusWriting(id);
  return true;
}

/** The pull request a thread works on, if it has one. */
export function threadPullRequest(shell: EnvironmentThreadShell | null): CardTool | null {
  const target = shell && threadPullRequestPanelTarget(shell);
  if (!target) return null;
  return { kind: "pull-request", ...withPullRequestUrlHost(target) };
}

/** The next free number of a thread's terminals. The rest of the id keeps it from being one this window has not heard of. */
function newTerminalId(threadRef: ScopedThreadRef): string {
  const { environmentId, threadId } = threadRef;
  const known = appAtomRegistry.get(knownTerminalSessionsAtom(environmentId, threadId)) ?? [];
  const key = scopedThreadKey(threadRef);
  const cards = Object.values(useCardStore.getState().cards).flatMap((card) =>
    card?.tool.kind === "terminal" && scopedThreadKey(card) === key ? [card.tool.terminalId] : [],
  );
  return nextTerminalId([...known.map(({ target }) => target.terminalId), ...cards], randomUUID());
}

export const newTerminalTool = (threadRef: ScopedThreadRef): CardTool => ({
  kind: "terminal",
  terminalId: newTerminalId(threadRef),
});

/** The terminals an agent or Symon took off the canvas, whose shells go on. The last one is last. */
let putAway: ReadonlyArray<Card> = [];
export function putCardAway(id: string): void {
  const card = cardOf(id);
  putPanesAside([id]);
  if (card?.tool.kind === "terminal") putAway = [...putAway, card];
}

/** The terminal of this thread that was put away last and still runs, else a new one. */
export function terminalToShow(threadRef: ScopedThreadRef): CardTool {
  const { environmentId, threadId } = threadRef;
  const known = appAtomRegistry.get(knownTerminalSessionsAtom(environmentId, threadId)) ?? [];
  const found = putAway.findLast(
    ({ tool, ...ref }) =>
      tool.kind === "terminal" &&
      scopedThreadKey(ref) === scopedThreadKey(threadRef) &&
      findCard(threadRef, tool) === undefined &&
      known.some(
        ({ target, state }) =>
          target.terminalId === tool.terminalId &&
          (state.status === "running" || state.status === "starting"),
      ),
  );
  putAway = putAway.filter((card) => card !== found);
  return found?.tool ?? newTerminalTool(threadRef);
}

/** Opens a terminal someone asked for, ready to type in. */
export function startTerminal(threadRef: ScopedThreadRef, spot: PaneSpot | null = null): void {
  const terminalId = newTerminalId(threadRef);
  if (openCard(threadRef, { kind: "terminal", terminalId }, spot))
    focusTerminal(threadRef, terminalId);
}

/** Opens a page of a thread's own browser on the canvas. Null when it could not open. */
async function openPage(threadRef: ScopedThreadRef, url?: string): Promise<string | null> {
  const opened = await openPreviewSession({
    openPreview: (input) =>
      runAtomCommand(appAtomRegistry, previewEnvironment.open, input, { reportFailure: false }),
    threadRef,
    ...(url === undefined ? {} : { url }),
  });
  return opened._tag === "Success" ? opened.value.tabId : null;
}

export async function openWebCard(
  threadRef: ScopedThreadRef,
  url?: string,
  spot: PaneSpot | null = null,
): Promise<string | null> {
  const tabId = await openPage(threadRef, url);
  if (tabId === null) return null;
  return openCard(threadRef, { kind: "web", tabId, ...(url === undefined ? {} : { url }) }, spot);
}

/** Opens a card's page again in a new tab, for one whose tab ended with the app. */
export async function reopenPage(id: string): Promise<void> {
  const card = cardOf(id);
  if (card?.tool.kind !== "web") return;
  const tabId = await openPage(card, card.tool.url);
  if (tabId === null) return;
  const tool = { ...card.tool, tabId };
  setCardTool(id, tool);
  recheckPages(card, tool);
}

/** Lets go of photos that no pane and no saved layout shows. */
export function forgetUnkept(items: ReadonlyArray<string>): void {
  const shown = new Set(listPanes(currentRoot()).flatMap(itemsOf));
  for (const item of items)
    if (!shown.has(item) && !isInSavedLayout(item) && !canComeBack(item)) forgetMedia(item);
}
window.addEventListener("pagehide", () => {
  const { closings } = useClosings.getState();
  useClosings.setState({ closings: [] });
  forgetUnkept(itemsClosedIn(closings));
});
const itemsClosedIn = (closings: ReadonlyArray<Closing>) =>
  closings.flatMap(({ panes }) => panes.flatMap(({ items }) => items));

/** Takes panes off the canvas. A card's page or terminal goes back to its thread's own panels. */
export function removePanes(ids: ReadonlyArray<string>): void {
  setSplitLayout(ids.reduce((root, id) => removePane(root, id) ?? MAIN_ONLY, currentRoot()));
  for (const id of ids) {
    if (isMediaPane(id)) {
      const items = itemsOf(id);
      setItems(id, []);
      forgetUnkept(items);
    }
    const card = cardOf(id);
    if (!card) continue;
    forgetCard(id);
    recheckPages(card, card.tool);
  }
}

const isTerminal = (id: string) => cardOf(id)?.tool.kind === "terminal";

/** Takes panes and labels off for the person, who can have them back. A terminal's shell ends for good. */
export function putPanesAside(ids: ReadonlyArray<string>): void {
  const { boxes } = useFreeCanvas.getState();
  const written = ids.filter(isLabel);
  const chat = ids.includes(MAIN_PANE);
  const closed = ids.filter((id) => id !== MAIN_PANE && !isLabel(id));
  const kept = closed.filter((id) => !isTerminal(id));
  const panes = kept.map((id) => ({
    id,
    card: cardOf(id),
    items: isMediaPane(id) ? itemsOf(id) : [],
    box: boxes[id],
  }));
  const before = without(closed.filter(isTerminal));
  if (chat) setFreeCanvas({ away: true });
  if (chat || panes.length + written.length > 0) {
    const labels = dropLabels(written);
    const dropped = rememberClosing({ panes, labels, chat, before, after: without(closed) });
    forgetUnkept(itemsClosedIn(dropped));
  }
  if (closed.length > 0) removePanes(closed);
}
const without = (ids: ReadonlyArray<string>) =>
  ids.reduce((root, id) => removePane(root, id) ?? MAIN_ONLY, currentRoot());

/** Brings the last closed panes back where they were. `mainKey` is the thread in the main pane. */
export function bringBackClosed(mainKey: string | null): boolean {
  const last = useClosings.getState().closings.at(-1);
  if (!last || listPanes(currentRoot()).length + last.panes.length > paneLimit()) return false;
  takeClosing();
  putLabelsBack(last.labels);
  if (last.chat) setFreeCanvas({ away: false });
  const open = listPanes(currentRoot());
  const panes = last.panes.filter(({ id }) => id !== mainKey && !open.includes(id));
  for (const { id, card, items } of panes) {
    if (card) {
      saveCard(id, card, card.tool);
      recheckPages(card, card.tool);
    }
    if (items.length > 1) setItems(id, items);
  }
  const { free } = useFreeCanvas.getState();
  // Tiled panes fit back in only while nothing else has moved.
  if (!free && panes.length === last.panes.length && sameLayout(currentRoot(), last.after))
    setSplitLayout(last.before);
  else
    for (const { id, box } of panes)
      if (free) addCard(id, { box });
      else placePane(id);
  const [first] = panes;
  if (first) goToCard(first.id);
  return true;
}
const sameLayout = (left: LayoutNode, right: LayoutNode) =>
  JSON.stringify(left) === JSON.stringify(right);

function endTool(ref: ScopedThreadRef, tool: CardTool): void {
  const { environmentId, threadId } = ref;
  if (tool.kind === "web") {
    void closePreviewSession({
      closePreview: (input) => runAtomCommand(appAtomRegistry, previewEnvironment.close, input),
      snapshot: readThreadPreviewState(ref).sessions[tool.tabId] ?? null,
      tabId: tool.tabId,
      threadRef: ref,
    });
  }
  if (tool.kind === "terminal") {
    const { terminalId } = tool;
    void holdTerminalIdWhileClosing(ref, terminalId, () =>
      runAtomCommand(appAtomRegistry, terminalEnvironment.close, {
        environmentId,
        input: { threadId, terminalId, deleteHistory: true },
      }),
    );
  }
}

/**
 * Shows a page that another one opened or turned into: beside it or in its place while that one is
 * on the canvas, and otherwise in the side panel.
 */
export function showPage(
  threadRef: ScopedThreadRef,
  tabId: string,
  fromTabId: string | null,
  how: "replace" | "beside" = "replace",
): void {
  const from =
    fromTabId === null ? undefined : findCard(threadRef, { kind: "web", tabId: fromTabId });
  const tool: CardTool = { kind: "web", tabId };
  if (from !== undefined && how === "replace") {
    setCardTool(from, tool);
    recheckPages(threadRef, tool);
    return;
  }
  if (from === undefined || openCard(threadRef, tool, { beside: from, side: "right" }) === null)
    useRightPanelStore.getState().openBrowser(threadRef, tabId);
}

/** Closes panes with what runs in them, once the person agrees to stop it. */
export async function closePanes(
  ids: ReadonlyArray<string>,
  terminalLabel?: string,
): Promise<void> {
  const cards = ids.flatMap((id) => cardOf(id) ?? []);
  const messages = await getMessages();
  const driven = cards.flatMap(({ tool, ...ref }) =>
    tool.kind === "web" &&
    readThreadPreviewState(ref).desktopByTabId[tool.tabId]?.controller === "agent"
      ? [tool.tabId]
      : [],
  );
  const warning = agentControlledBrowserCloseConfirmation(
    driven.map((tabId) => ({ id: `browser:${tabId}`, kind: "preview", resourceId: tabId })),
    Object.fromEntries(driven.map((tabId) => [tabId, { controller: "agent" }])),
    messages,
  );
  if (warning && !(await requestConfirmDialog(warning, { variant: "destructive" }))) return;
  const [label, ...labels] = cards.flatMap(({ tool }) =>
    tool.kind === "terminal" ? [terminalLabel ?? getTerminalLabel(tool.terminalId, messages)] : [],
  );
  if (label !== undefined && !(await confirmTerminalClose([label, ...labels], window))) return;
  putPanesAside(ids);
  for (const { tool, ...ref } of cards) endTool(ref, tool);
}

/** For a shell that has ended, or that the person already chose to end. */
export function endTerminalCard(id: string): void {
  const card = cardOf(id);
  if (!card) return;
  const { tool, ...ref } = card;
  removePanes([id]);
  endTool(ref, tool);
}

export const sidePanes = () => listPanes(currentRoot()).filter((id) => id !== MAIN_PANE);
export const tidyCanvas = () =>
  useFreeCanvas.getState().free ? tidyFreeCanvas() : setSplitLayout(tidyLayout(currentRoot()));

/** The code map needs the room of the canvas, so the side panel has no place for it. */
export const canMoveToPanel = (tool: CardTool) => tool.kind !== "map";

/** Shows a card in its thread's side panel instead. */
export function moveCardToPanel(id: string): void {
  const card = cardOf(id);
  if (!card || !canMoveToPanel(card.tool)) return;
  const { tool, ...ref } = card;
  removePanes([id]);
  const panel = useRightPanelStore.getState();
  switch (tool.kind) {
    case "web":
      return panel.openBrowser(ref, tool.tabId);
    case "terminal":
      return panel.openTerminal(ref, tool.terminalId);
    case "files":
      return tool.path === null ? panel.open(ref, "files") : panel.openFile(ref, tool.path);
    case "changes":
      return panel.open(ref, "diff");
    case "notes":
      return panel.openNotes(ref);
    case "subagents":
      return panel.open(ref, "subagents");
    case "pull-request":
      return panel.openPullRequest(ref, tool);
    case "issue":
      return panel.openIssue(ref, tool);
  }
}

function surfaceTools(surface: RightPanelSurface, ref: ScopedThreadRef): ReadonlyArray<CardTool> {
  switch (surface.kind) {
    case "preview": {
      if (surface.resourceId === null) return [];
      const { sessions, desktopByTabId } = readThreadPreviewState(ref);
      const tabId = surface.resourceId;
      const status = previewNavStatus(sessions[tabId] ?? null, desktopByTabId[tabId] ?? null);
      return [{ kind: "web", tabId, ...(status._tag === "Idle" ? {} : { url: status.url }) }];
    }
    case "terminal":
      return surface.terminalIds.map((terminalId) => ({ kind: "terminal", terminalId }));
    case "files":
      return [{ kind: "files", path: null }];
    case "file":
      if (surface.attachment) return [];
      return [
        surface.projectRoot ? { kind: "notes" } : { kind: "files", path: surface.relativePath },
      ];
    case "diff":
      return [{ kind: "changes" }];
    case "subagents":
      return [{ kind: "subagents" }];
    case "pull-request": {
      const { id: _id, revealUrl: _reveal, detailTab: _tab, ...tool } = surface;
      return [tool];
    }
    case "issue": {
      const { id: _id, ...tool } = surface;
      return [tool];
    }
    default:
      return [];
  }
}

export const canMoveToCanvas = (surface: RightPanelSurface, ref: ScopedThreadRef) => {
  const count = surface.kind === "thread" ? 1 : surfaceTools(surface, ref).length;
  return (
    count > 0 &&
    listPanes(currentRoot()).length + count <= paneLimit() &&
    readThreadShell(ref) !== null
  );
};

/** Gives a side panel tab its own pane on the canvas, with its page or terminals still running. */
export function moveSurfaceToCanvas(
  ref: ScopedThreadRef,
  surface: RightPanelSurface,
  spot: PaneSpot | null = null,
): void {
  if (surface.kind === "thread") {
    placePane(scopedThreadKey({ ...ref, threadId: surface.threadId }), spot);
  }
  let next = spot;
  for (const tool of surfaceTools(surface, ref)) {
    const id = openCard(ref, tool, next);
    if (id !== null && next !== null)
      next = {
        beside: id,
        side:
          "side" in next && (next.side === "left" || next.side === "right") ? "bottom" : "right",
      };
  }
  useRightPanelStore.getState().closeSurface(ref, surface.id);
}

export async function addMediaFiles(
  files: ReadonlyArray<File>,
  spot: PaneSpot | null = null,
): Promise<void> {
  const messages = await getMessages();
  let next = spot;
  for (const file of files) {
    const id = newMediaPane();
    const saved =
      isShownFile(file) &&
      (await saveMedia(id, file).then(
        () => true,
        () => false,
      ));
    if (!saved) {
      toastManager.add({
        type: "error",
        title: messages(msg`Could not add ${{ name: file.name }}`),
      });
      continue;
    }
    if (!placePane(id, next)) {
      forgetMedia(id);
      toastManager.add({ type: "error", title: messages(msg("The workspace is full")) });
      return;
    }
    if (next !== null) next = { beside: id, side: "right" };
  }
}
