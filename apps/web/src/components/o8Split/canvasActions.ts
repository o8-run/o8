/* oxlint-disable oper8/no-untranslated-copy -- every message here is read by the agent that asked */
import { parseScopedThreadKey, scopedThreadKey } from "@oper8/client-runtime/environment";
import { resolveAssetUrl } from "@oper8/client-runtime/state/assets";
import { executeAtomQuery } from "@oper8/client-runtime/state/runtime";
import type { EnvironmentId, ThreadId } from "@oper8/contracts/baseSchemas";
import type { O8CanvasAction, O8CanvasPane } from "@oper8/contracts/o8Canvas";
import { fileBasename } from "@oper8/shared/path";

import type { ScopedThreadRef } from "@oper8/contracts/environment";

import { appAtomRegistry } from "../../rpc/atomRegistry";
import { assetEnvironment } from "../../state/assets";
import { environmentSession } from "../../state/session";
import { previewNavStatus, readThreadPreviewState } from "../../previewStateStore";
import { type CardTool, REVIEWS_PANE, SYMON_PANE, cardOf, isCardPane } from "./canvasCards";
import {
  type BesidePane,
  isCanvasFull,
  openCard,
  openReviews,
  openSymon,
  openWebCard,
  placePane,
  putCardAway,
  terminalToShow,
  tidyCanvas,
} from "./canvasCardActions";
import {
  forgetMedia,
  isMediaPane,
  isShownFile,
  mediaAspect,
  mediaItem,
  mediaOf,
  newMediaPane,
  saveMedia,
} from "./canvasMedia";
import { drawOnPhoto, setGround, useGround } from "./canvasGround";
import { toCanvas, toScreen } from "./freeCanvas";
import { saveLayout } from "./layoutActions";
import { type SavedLayout, findLayout } from "./savedLayouts";
import {
  LEAST,
  CORNER_GAP,
  bringChatBack,
  cornerSize,
  closeFreeCanvas,
  openFreeCanvas,
  paneLimit,
  putChatAway,
  reveal,
  shownBoxes,
} from "./freeCanvasActions";
import { glideTo, raise, useFreeCanvas } from "./freeCanvasStore";
import { canvasSize } from "./mediaPlacement";
import { itemsOf } from "./mediaStacks";
import { spreadStack, stackPanes } from "./stackActions";
import { MAIN_PANE, type Rect, listPanes, measureLayout, resizePane } from "./splitLayout";
import { setSplitLayout, useSplitLayoutStore } from "./splitLayoutStore";

export interface Canvas {
  readonly environmentId: EnvironmentId;
  readonly mainKey: string | null;
  readonly openLayout: (layout: SavedLayout) => Promise<void>;
  readonly openThread: (ref: ScopedThreadRef) => Promise<void>;
}

const percent = (share: number) => Math.round(share * 1000) / 10;
const currentRoot = () => useSplitLayoutStore.getState().root;

/** Agents know a thread's pane by the thread's own id, unless it lives in another environment. */
function agentPaneId(id: string, environmentId: EnvironmentId): string {
  const ref =
    isMediaPane(id) || isCardPane(id) || id === MAIN_PANE ? null : parseScopedThreadKey(id);
  return ref?.environmentId === environmentId ? ref.threadId : id;
}

/** Where each pane is on screen, in shares of the workspace. */
function placesNow(): ReadonlyArray<readonly [string, Rect]> {
  const { free, view, boxes, cornered } = useFreeCanvas.getState();
  if (!free) return [...measureLayout(currentRoot()).panes];
  const { width, height } = canvasSize();
  const shareOf = ({ x, y, w, h }: Rect): Rect => ({
    x: x / width,
    y: y / height,
    w: w / width,
    h: h / height,
  });
  const cards = shownBoxes().map(([id, box]) => [id, shareOf(toScreen(view, box))] as const);
  const kept = cornered && boxes[cornered];
  if (!kept) return cards;
  const { width: w, height: h } = cornerSize(cornered, kept);
  const place = { x: width - CORNER_GAP - w, y: height - CORNER_GAP - h, w, h };
  return [...cards, [cornered, shareOf(place)]];
}

export const describeLayout = () => (useFreeCanvas.getState().free ? "free" : "tiled");

export function describePanes({
  environmentId,
  mainKey,
}: Pick<Canvas, "environmentId" | "mainKey">): ReadonlyArray<O8CanvasPane> {
  return placesNow().map(([id, rect]) => {
    const at = {
      pane: agentPaneId(id, environmentId),
      x: percent(rect.x),
      y: percent(rect.y),
      width: percent(rect.w),
      height: percent(rect.h),
    };
    if (isMediaPane(id)) {
      const media = mediaOf(id);
      return {
        ...at,
        kind: media?.kind === "video" ? "video" : "photo",
        ...(media
          ? {
              name: itemsOf(id)
                .flatMap((item) => mediaItem(item)?.name ?? [])
                .join(", "),
            }
          : {}),
      };
    }
    if (id === SYMON_PANE) return { ...at, kind: "symon" };
    if (id === REVIEWS_PANE) return { ...at, kind: "reviews" };
    const card = cardOf(id);
    if (card) return { ...at, ...describeCard(card.tool, card), threadId: card.threadId };
    const key = id === MAIN_PANE ? mainKey : id;
    const threadId = key === null ? undefined : parseScopedThreadKey(key)?.threadId;
    return { ...at, kind: "thread", ...(threadId === undefined ? {} : { threadId }) };
  });
}

function describeCard(tool: CardTool, ref: ScopedThreadRef) {
  if (tool.kind === "map")
    return { kind: "files", map: true, ...(tool.path === "" ? {} : { path: tool.path }) } as const;
  const { kind } = tool;
  if (kind === "files" && tool.path !== null) return { kind, path: tool.path };
  if (kind !== "web") return { kind };
  const { tabId } = tool;
  const { sessions, desktopByTabId } = readThreadPreviewState(ref);
  const page = previewNavStatus(sessions[tabId] ?? null, desktopByTabId[tabId] ?? null);
  return {
    kind,
    tabId,
    ...(page._tag === "Idle" ? {} : { url: page.url, name: page.title }),
  };
}

function sizedBox(
  box: Rect,
  aspect: number | undefined,
  size: { readonly width: number | undefined; readonly height: number | undefined },
): Rect {
  if (aspect !== undefined) {
    const w = size.width ?? (size.height ?? box.h) * aspect;
    return { ...box, w, h: w / aspect };
  }
  return {
    ...box,
    w: Math.max(LEAST.width, size.width ?? box.w),
    h: Math.max(LEAST.height, size.height ?? box.h),
  };
}

const isShownPath = (path: string) =>
  /\.(png|jpe?g|gif|webp|avif|svg|bmp|ico|mp4|m4v|mov|webm|ogv)$/i.test(path);

async function readFile(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  path: string,
): Promise<File | null> {
  const minted = await executeAtomQuery(
    appAtomRegistry,
    assetEnvironment.createUrl({
      environmentId,
      input: { resource: { _tag: "media-file", threadId, path } },
    }),
    { label: "canvas file", reportFailure: false, refresh: true },
  );
  const connection = appAtomRegistry.get(
    environmentSession.preparedConnectionValueAtom(environmentId),
  );
  if (minted._tag !== "Success" || connection._tag === "None") return null;
  const url = resolveAssetUrl(connection.value.httpBaseUrl, minted.value.relativeUrl);
  const response = url === null ? null : await fetch(url).catch(() => null);
  if (!response?.ok) return null;
  const bytes = await response.blob();
  return new File([bytes], fileBasename(path), { type: bytes.type });
}

/** Carries out what an agent asked. Resolves with why not, or null once it is done. */
export async function act(
  canvas: Canvas,
  asker: ThreadId | null,
  action: O8CanvasAction,
): Promise<string | null> {
  const { environmentId, mainKey } = canvas;
  const main = mainKey === null ? null : parseScopedThreadKey(mainKey);
  const threadId = asker ?? (main?.environmentId === environmentId ? main.threadId : null);
  const noChat = "Files, pages and tools open as a chat, and none is open. Open a thread first.";
  const threadPane = (id: string) => {
    const key = scopedThreadKey({ environmentId, threadId: id as ThreadId });
    return key === mainKey ? MAIN_PANE : key;
  };
  const findPane = (pane: string) => {
    const panes = listPanes(currentRoot());
    return [pane, threadPane(pane)].find((id) => panes.includes(id)) ?? null;
  };
  const missing = (pane: string) => `There is no pane ${pane}. List the canvas for their ids.`;
  switch (action._tag) {
    case "list":
      return null;
    case "goTo":
      await canvas.openThread({ environmentId, threadId: action.threadId });
      return null;
    case "tidy":
      tidyCanvas();
      return null;
    case "save":
      saveLayout(action.name, mainKey);
      return null;
    case "restore": {
      const layout = findLayout(action.name);
      if (!layout) return `There is no saved layout ${action.name}. List names them.`;
      await canvas.openLayout(layout);
      return null;
    }
    case "arrange":
      if (action.layout === "free") openFreeCanvas();
      else closeFreeCanvas();
      return null;
    case "move":
    case "resize": {
      const id = findPane(action.pane);
      if (id === null) return missing(action.pane);
      const { free, view, boxes } = useFreeCanvas.getState();
      const box = boxes[id];
      if (free && box) {
        const area = canvasSize();
        const next =
          action._tag === "move"
            ? {
                ...box,
                ...toCanvas(view, {
                  x: (action.x / 100) * area.width,
                  y: (action.y / 100) * area.height,
                }),
              }
            : sizedBox(box, isMediaPane(id) ? mediaAspect(id) : undefined, {
                width: action.width && ((action.width / 100) * area.width) / view.zoom,
                height: action.height && ((action.height / 100) * area.height) / view.zoom,
              });
        glideTo({ boxes: { ...boxes, [id]: next } });
        raise(id);
        reveal(id);
        return null;
      }
      if (action._tag === "move") return "Only the free layout has places. Switch to it first.";
      let root = currentRoot();
      if (action.width !== undefined) root = resizePane(root, id, "row", action.width / 100);
      if (action.height !== undefined) root = resizePane(root, id, "col", action.height / 100);
      if (root === currentRoot()) return "Nothing is beside that pane in that direction.";
      setSplitLayout(root);
      return null;
    }
    case "close": {
      const id = findPane(action.pane);
      if (id === null) return missing(action.pane);
      if (id === MAIN_PANE) {
        if (!useFreeCanvas.getState().free) return "The person opened that chat, so it stays.";
        putChatAway(mainKey === null ? null : parseScopedThreadKey(mainKey));
        return null;
      }
      putCardAway(id);
      return null;
    }
    case "stack": {
      const id = findPane(action.pane);
      const onto = findPane(action.onto);
      if (id === null) return missing(action.pane);
      if (onto === null) return missing(action.onto);
      if (id === onto || !isMediaPane(id) || !isMediaPane(onto))
        return "Only a photo or video can go on another photo or video.";
      stackPanes(id, onto);
      reveal(onto);
      return null;
    }
    case "spread": {
      const id = findPane(action.pane);
      if (id === null) return missing(action.pane);
      if (itemsOf(id).length < 2) return "That pane is not a stack.";
      spreadStack(id);
      reveal(id);
      return null;
    }
    case "backdrop":
      if (action.backdrop === "photo" && !useGround.getState().hasPhoto)
        return "No photo has been the backdrop yet. Give the path of one.";
      setGround(action.backdrop);
      return null;
    case "backdropPhoto": {
      if (threadId === null) return noChat;
      const file = await readFile(environmentId, threadId, action.path);
      if (file === null || !file.type.startsWith("image/"))
        return `${action.path} could not be read as a photo.`;
      return (await drawOnPhoto(file)) ? null : `${action.path} could not be shown.`;
    }
    case "open": {
      const { shown } = action;
      const spotNow = (): BesidePane | null => {
        if (action.beside === undefined && action.side === undefined) return null;
        const beside = findPane(action.beside ?? MAIN_PANE);
        return beside === null ? null : { beside, side: action.side ?? "right" };
      };
      if (action.beside !== undefined && findPane(action.beside) === null)
        return missing(action.beside);
      const full = `The canvas already has ${paneLimit()} panes. Close one first.`;
      if (shown._tag === "pane" || shown._tag === "thread") {
        const id = shown._tag === "pane" ? findPane(shown.pane) : threadPane(shown.threadId);
        if (id === null) return missing(shown._tag === "pane" ? shown.pane : shown.threadId);
        const open = listPanes(currentRoot()).includes(id);
        const spot = spotNow();
        // A pane that is open already stays where it is until it is asked to move.
        if (open && spot === null) {
          if (!useFreeCanvas.getState().free) return null;
          if (id === MAIN_PANE) bringChatBack();
          raise(id);
          reveal(id);
          return null;
        }
        if (id === spot?.beside)
          return id === MAIN_PANE ? "That chat is already the main one." : null;
        return placePane(id, spot) ? null : full;
      }
      if (isCanvasFull()) return full;
      const tool = shown._tag === "tool" ? shown.tool : null;
      if (tool === "symon") return openSymon(spotNow()) ? null : full;
      if (tool === "reviews") return openReviews(spotNow()) ? null : full;
      if (threadId === null) return noChat;
      const ownThread: ScopedThreadRef = { environmentId, threadId };
      if (shown._tag === "web") {
        const opened = await openWebCard(ownThread, shown.url, spotNow());
        return opened === null ? `${shown.url} could not be opened.` : null;
      }
      if (tool !== null) {
        const card: CardTool =
          tool === "terminal"
            ? terminalToShow(ownThread)
            : tool === "files"
              ? shown._tag === "tool" && shown.map
                ? { kind: "map", path: "" }
                : { kind: tool, path: null }
              : { kind: tool };
        return openCard(ownThread, card, spotNow()) === null ? full : null;
      }
      if (shown._tag !== "file") return null;
      const file = await readFile(environmentId, threadId, shown.path);
      if (file === null || !isShownFile(file)) {
        if (isShownPath(shown.path)) return `${shown.path} could not be read.`;
        const card = { kind: "files", path: shown.path } as const;
        return openCard(ownThread, card, spotNow()) === null ? full : null;
      }
      const id = newMediaPane();
      const saved = await saveMedia(id, file).then(
        () => true,
        () => false,
      );
      if (!saved) return `${shown.path} could not be shown.`;
      // The person may have changed the layout while the file loaded.
      if (placePane(id, spotNow())) return null;
      forgetMedia(id);
      return full;
    }
  }
}
