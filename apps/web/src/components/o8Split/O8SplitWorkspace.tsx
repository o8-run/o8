import { useAtomValue } from "@effect/atom-react";
import { parseScopedThreadKey, scopedThreadKey } from "@oper8/client-runtime/environment";
import type { ScopedThreadRef } from "@oper8/contracts/environment";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import {
  type CSSProperties,
  type DragEvent,
  type MouseEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { useThreadUndoNotice } from "../../hooks/showThreadUndoNotice";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { useRightPanelSheetLayout } from "../../hooks/useRightPanelSheetLayout";
import { resolveShortcutCommand } from "../../keybindings";
import { isEditableFocused } from "../../lib/editableFocus";
import { observeResize } from "../../lib/observeResize";
import { isPreviewFocused } from "../../lib/previewFocus";
import { isTerminalFocused } from "../../lib/terminalFocus";
import { cn } from "../../lib/utils";
import { usePanelAnimationSettings, usePanelPresence } from "../../panelAnimations";
import { selectThreadRightPanelState, useRightPanelStore } from "../../rightPanelStore";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { environmentThreadShells } from "../../state/threads";
import { buildThreadRouteParams } from "../../threadRoutes";
import { ESCAPE_LAYER_SELECTOR } from "../chat/composerFocusRedirect";
import {
  THREAD_CONTEXT_DROP_EVENT,
  type ThreadContextDragGhost,
  threadContextDropTargetProps,
  useThreadContextDragGhost,
} from "../chat/threadContextDrag";
import type { ThreadContextDropRef } from "../chat/threadContextDrop.logic";
import { toastManager } from "../ui/toast";
import {
  forgetMedia,
  holdsMedia,
  isMediaPane,
  isShownFile,
  newMediaPane,
  saveMedia,
} from "./canvasMedia";
import { usePaneContextMenu } from "./canvasContextMenus";
import { useGround } from "./canvasGround";
import { O8CanvasGround } from "./O8MovingGround";
import { isCardPane, newCardPane } from "./canvasCards";
import { bringBackClosed, putPanesAside } from "./canvasCardActions";
import { CARD_RADIUS, cardClip, WINDOW_RADIUS } from "./corners";
import { releaseUndo, useClosings } from "./closedPanes";
import { fitMedia, placeMedia } from "./mediaPlacement";
import { O8CanvasControl } from "./O8CanvasControl";
import { O8CardPane } from "./O8CardPane";
import { O8LayoutsDialog } from "./O8LayoutsDialog";
import { O8MediaPane } from "./O8MediaPane";
import {
  ClosePaneButton,
  O8SplitPane,
  PaneButtons,
  WINDOW_CONTROLS_INSET_CLASS,
} from "./O8SplitPane";
import { O8FreeCanvas } from "./O8FreeCanvas";
import { type TabDrop, TabDropContext } from "./O8TabPull";
import { O8PaneBox } from "./O8FreePane";
import { CardFace } from "./cardFace";
import { CardStatus } from "./cardStatus";
import { type Point, toScreen } from "./freeCanvas";
import {
  addCard,
  undoTidy,
  followMain,
  pointOnCanvas,
  putChatAway,
  showOpenedChat,
  sizeOf,
} from "./freeCanvasActions";
import { rememberOpenChat, useMeetSymon } from "./firstScreen";
import { useFreeCanvas } from "./freeCanvasStore";
import "./o8Split.css";
import { catchQuarter, fitFraction, snapFraction } from "./paneFit";
import {
  type Divider,
  type LayoutNode,
  MAIN_ONLY,
  MAIN_PANE,
  type Rect,
  type SplitZone,
  containsPoint,
  dropPane,
  listPanes,
  mapPanes,
  measureLayout,
  nearestSide,
  pickZone,
  removePane,
  resizeSplit,
} from "./splitLayout";
import { expandPane, setSplitLayout, useSplitLayoutStore } from "./splitLayoutStore";

/** Over every card and what the open canvas draws over them, under menus and the dividers' own. */
const EXPANDED_Z = 45;
const SETTLE_MS = 160;
const KEY_STEP = 0.05;
const cardShape = (top: boolean, bottom: boolean) =>
  ({
    "--o8-card-clip": cardClip(3, { top, bottom }),
    "--o8-card-radius": `${CARD_RADIUS}px ${top ? WINDOW_RADIUS : CARD_RADIUS}px ${bottom ? WINDOW_RADIUS : CARD_RADIUS}px ${CARD_RADIUS}px`,
  }) as CSSProperties;
const CARD_SHAPE = cardShape(false, false);
const TOP_RIGHT_SHAPE = cardShape(true, false);
const BOTTOM_RIGHT_SHAPE = cardShape(false, true);
const RIGHT_SHAPE = cardShape(true, true);

interface DropPreview {
  /** The dragged pane's id, or the one a dragged thread would get. */
  readonly id: string;
  readonly target: string;
  readonly zone: SplitZone;
  /** On the open canvas, where on it instead of beside what. */
  readonly at?: Point;
  /** What a card that is not there yet will show. */
  readonly kind?: string;
}

const samePreview = (a: DropPreview | null, b: DropPreview | null) =>
  a === b ||
  (a?.id === b?.id &&
    a?.target === b?.target &&
    a?.zone === b?.zone &&
    a?.at?.x === b?.at?.x &&
    a?.at?.y === b?.at?.y);

/** The panes share the workspace's width less the docked side panel's, which `useDockWidth` sets. */
const boxStyle = (rect: Rect): CSSProperties => ({
  left: `calc((100% - var(--o8-dock, 0px)) * ${rect.x})`,
  top: `${rect.y * 100}%`,
  width: `calc((100% - var(--o8-dock, 0px)) * ${rect.w})`,
  height: `${rect.h * 100}%`,
});

/** A dropped file opens a pane at a chat's edges only: anywhere else it is attached, as before. */
const FILE_EDGE = { x: 0.2, y: 0.2 };

/** Where a pane held at a point would land, or null when nothing there takes it. */
function previewAt(held: {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly box: DOMRect;
  readonly saved: LayoutNode;
  readonly composers: ReadonlyArray<Rect>;
  readonly file?: boolean;
}): DropPreview | null {
  const { id, x, y, box, saved, composers } = held;
  if (composers.some((rect) => containsPoint(rect, x, y))) return null;
  for (const [target, rect] of measureLayout(saved).panes) {
    const pane = {
      x: box.x + rect.x * box.width,
      y: box.y + rect.y * box.height,
      w: rect.w * box.width,
      h: rect.h * box.height,
    };
    if (!containsPoint(pane, x, y)) continue;
    if (target === id) return null;
    // The bottom edge starts above the message box, or no point on it would split.
    const composer = composers.find((rect) =>
      containsPoint(pane, rect.x + rect.w / 2, rect.y + rect.h / 2),
    );
    const open = composer ? { ...pane, h: composer.y - pane.y } : pane;
    // Dropping onto a file or a card would close it, so something new goes beside it.
    const fresh = held.file || !listPanes(saved).includes(id);
    const zone = (isThreadPane(target) ? fresh && isCardPane(id) : fresh)
      ? nearestSide(open, x, y)
      : pickZone(open, x, y, held.file ? FILE_EDGE : undefined);
    const fits = zone !== "center" && dropPane(saved, id, target, zone) !== saved;
    if (!fits && (held.file || (zone !== "center" && !isThreadPane(target)))) return null;
    return { id, target, zone: fits ? zone : "center" };
  }
  return null;
}

/** On the open canvas a drop lands where it is held, except in a message box, or a file on a chat. */
function freePreviewAt(held: {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly box: DOMRect;
  readonly composers: ReadonlyArray<Rect>;
  readonly file?: boolean;
}): DropPreview | null {
  const { id, x, y, box, composers } = held;
  if (!containsPoint({ x: box.x, y: box.y, w: box.width, h: box.height }, x, y)) return null;
  if (composers.some((rect) => containsPoint(rect, x, y))) return null;
  if (held.file) {
    const under = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-o8-pane]");
    if (under && isThreadPane(under.dataset.o8Pane ?? "")) return null;
  }
  const at = pointOnCanvas({ x: x - box.x, y: y - box.y });
  return { id, target: MAIN_PANE, zone: "right", at };
}

const WHOLE: Rect = { x: 0, y: 0, w: 1, h: 1 };
const isThreadPane = (id: string) => !isMediaPane(id) && !isCardPane(id);
const touchesRight = (rect: Rect) => rect.x + rect.w > 0.999;

/** A docked side panel is between the cards and the window's corners. */
function shapeAt(rect: Rect, docked: boolean): CSSProperties {
  if (docked || !touchesRight(rect)) return CARD_SHAPE;
  const bottom = rect.y + rect.h > 0.999;
  if (rect.y > 0) return bottom ? BOTTOM_RIGHT_SHAPE : CARD_SHAPE;
  return bottom ? RIGHT_SHAPE : TOP_RIGHT_SHAPE;
}

/**
 * Shows threads beside the open one. `children` is the route's own chat: it stays mounted, in the
 * same place in the tree, however the workspace is split.
 */
export function O8SplitWorkspace(props: {
  readonly threadRef: ScopedThreadRef | null;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const narrow = useMediaQuery("max-md");
  const mainKey = props.threadRef === null ? null : scopedThreadKey(props.threadRef);
  const stored = useSplitLayoutStore((state) => state.root);
  const free = useFreeCanvas((state) => state.free) && !narrow;
  const away = useFreeCanvas((state) => state.away) && free;
  const ground = useGround((state) => state.ground);
  const gliding = useFreeCanvas((state) => state.gliding);
  const hiddenKeys = useAtomValue(environmentThreadShells.hiddenThreadKeysAtom);
  // A thread the tag filter hides keeps its place for when the filter is off.
  const saved = narrow
    ? MAIN_ONLY
    : listPanes(stored)
        .filter((id) => hiddenKeys.has(id))
        .reduce<LayoutNode>((root, id) => removePane(root, id) ?? MAIN_ONLY, stored);
  const [preview, setPreview] = useState<DropPreview | null>(null);
  const [resized, setResized] = useState<LayoutNode | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const areaRef = useRef<HTMLDivElement>(null);
  const panel = useMainPanel(props.threadRef, mainKey);
  useMeetSymon(!narrow);

  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- stores the open chat for the next window
  useEffect(() => rememberOpenChat(mainKey), [mainKey]);

  // Threads stay where they are on screen: only which pane is the main one moves.
  const lastMainRef = useRef(mainKey);
  const openedRef = useRef(mainKey);
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- moves the main pane in the saved layout when the route moves onto a thread that already has a pane, before that thread paints twice
  useLayoutEffect(() => {
    const last = lastMainRef.current;
    lastMainRef.current = mainKey;
    const { root } = useSplitLayoutStore.getState();
    if (mainKey === null || !listPanes(root).includes(mainKey)) return;
    const left = last === null || last === mainKey ? null : last;
    followMain(mainKey, left);
    const rest = left === null ? removePane(root, MAIN_PANE) : root;
    setSplitLayout(
      mapPanes(rest ?? MAIN_ONLY, (id) =>
        id === mainKey ? MAIN_PANE : id === MAIN_PANE ? (left ?? id) : id,
      ),
    );
  }, [mainKey]);

  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- when the route opens another thread, brings it out from behind a card that fills the canvas, and into view on the open one
  useLayoutEffect(() => {
    if (openedRef.current !== mainKey) {
      expandPane(null);
      showOpenedChat();
    }
    openedRef.current = mainKey;
  }, [mainKey]);

  const shown =
    preview !== null && preview.at === undefined && preview.zone !== "center"
      ? dropPane(saved, preview.id, preview.target, preview.zone)
      : (resized ?? saved);
  const { panes, dividers } = measureLayout(shown);
  const split = free || panes.size > 1;
  const expandedPane = useSplitLayoutStore((state) => state.expanded);
  const expanded = expandedPane !== null && panes.has(expandedPane) ? expandedPane : null;
  // A dragged thread without a pane yet has only its slot until it is dropped.
  const slot =
    preview === null
      ? undefined
      : preview.at
        ? WHOLE
        : panes.get(preview.zone === "center" ? preview.target : preview.id);
  const savedPanes = new Set(listPanes(saved));
  usePaneMotion(areaRef, shown, mainKey, resized === null && !free);
  const docked = split && panel.docked && !away;
  useDockWidth(rootRef, docked, mainKey);

  const open = (key: string) => {
    const threadRef = parseScopedThreadKey(key);
    if (threadRef === null) return;
    void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(threadRef) });
  };
  const drop = (threads: ReadonlyArray<ScopedThreadRef>) => {
    if (preview === null) return;
    const { id, target, zone, at } = preview;
    if (at) {
      threads.forEach((thread, index) => {
        const key = scopedThreadKey(thread);
        const added = addCard(key === mainKey ? MAIN_PANE : key, index === 0 ? { at } : {});
        if (!added) toastManager.add({ type: "error", title: gt`The workspace is full` });
      });
      return;
    }
    if (zone === "center" && target === MAIN_PANE && !savedPanes.has(id)) return open(id);
    let next = dropPane(saved, id, target, zone);
    let after = id;
    const side = zone === "top" || zone === "bottom" ? "bottom" : "right";
    for (const thread of threads.slice(1)) {
      const key = scopedThreadKey(thread);
      if (key === mainKey) continue;
      next = dropPane(next, key, after, side);
      if (listPanes(next).includes(key)) after = key;
    }
    setSplitLayout(next);
  };

  // Measured once a drag, as in SplitDropLayer: later, a preview has moved the message boxes.
  const composersRef = useRef<ReadonlyArray<Rect> | null>(null);
  const holdPane = (
    id: string,
    point: { readonly x: number; readonly y: number },
    file = false,
  ) => {
    const workspace = rootRef.current;
    const box = areaRef.current?.getBoundingClientRect();
    if (!workspace || !box) return null;
    const composers = composersRef.current ?? measureComposers(workspace);
    composersRef.current = composers;
    const next = free
      ? freePreviewAt({ id, ...point, box, composers, file })
      : previewAt({ id, ...point, box, saved, composers, file });
    if (!samePreview(preview, next)) setPreview(next);
    return next;
  };
  const releasePane = () => {
    composersRef.current = null;
    setPreview(null);
  };
  const dropHeldPane = () => {
    if (preview !== null) {
      const next = dropPane(saved, preview.id, preview.target, preview.zone);
      if (isMediaPane(preview.id)) placeMedia(next, preview.id);
      else setSplitLayout(next);
    }
    releasePane();
  };
  const dropFiles = async (files: ReadonlyArray<File>, at: DropPreview) => {
    let { id, target, zone, at: spot } = at;
    for (const file of files) {
      const saving = await saveMedia(id, file).then(
        () => true,
        () => false,
      );
      if (!saving) {
        toastManager.add({ type: "error", title: gt`Could not add ${{ name: file.name }}` });
        continue;
      }
      const { root } = useSplitLayoutStore.getState();
      const next = free ? root : dropPane(root, id, target, zone);
      if (free ? !addCard(id, spot ? { at: spot } : {}) : next === root) {
        forgetMedia(id);
        toastManager.add({ type: "error", title: gt`The workspace is full` });
        break;
      }
      if (!free) placeMedia(next, id);
      spot = undefined;
      target = id;
      zone = zone === "top" || zone === "bottom" ? "right" : "bottom";
      id = newMediaPane();
    }
    releasePane();
  };
  const tabPaneRef = useRef<string | null>(null);
  const tabDrop: TabDrop = {
    onMove: (point, kind) => {
      if (panel.maximized || expanded !== null) return;
      const id = tabPaneRef.current ?? newCardPane();
      tabPaneRef.current = id;
      const next = holdPane(id, point);
      if (next?.at) setPreview({ ...next, kind });
    },
    onDrop: () => {
      tabPaneRef.current = null;
      releasePane();
      if (preview === null) return null;
      if (preview.at) return { at: preview.at };
      return preview.zone === "center" ? null : { beside: preview.target, side: preview.zone };
    },
    onCancel: () => {
      if (tabPaneRef.current === null) return;
      tabPaneRef.current = null;
      releasePane();
    },
  };
  const filePaneRef = useRef<string | null>(null);
  const fileHandlers = {
    onDragOverCapture: (event: DragEvent) => {
      if (!event.dataTransfer.types.includes("Files") || !holdsMedia(event.dataTransfer)) return;
      const id = filePaneRef.current ?? newMediaPane();
      filePaneRef.current = id;
      if (holdPane(id, { x: event.clientX, y: event.clientY }, true) === null) return;
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = "copy";
    },
    onDragLeave: (event: DragEvent) => {
      if (filePaneRef.current === null) return;
      if (rootRef.current?.contains(event.relatedTarget as Node | null)) return;
      filePaneRef.current = null;
      releasePane();
    },
    onDropCapture: (event: DragEvent) => {
      if (filePaneRef.current === null) return;
      filePaneRef.current = null;
      if (preview === null) return releasePane();
      event.preventDefault();
      event.stopPropagation();
      void dropFiles([...event.dataTransfer.files].filter(isShownFile), preview);
    },
  };

  const mainRect = panes.get(MAIN_PANE) ?? WHOLE;
  // Ordered by id: React moves the nodes of keyed children that change order, and a moved scroller
  // starts over.
  const sidePanes = [...panes]
    .filter(([id]) => id !== MAIN_PANE && id !== mainKey && savedPanes.has(id))
    .toSorted(([left], [right]) => (left < right ? -1 : 1));
  const sideThread = listPanes(shown).find(
    (id) => isThreadPane(id) && savedPanes.has(id) && id !== MAIN_PANE && id !== mainKey,
  );
  const closeMain = () => {
    const next = sideThread;
    if (next === undefined) return;
    // With no last thread to keep, the pane is dropped when the route moves to the next one.
    lastMainRef.current = null;
    open(next);
  };
  const openPaneMenu = usePaneContextMenu();
  const covered = panel.maximized || (expanded !== null && expanded !== MAIN_PANE);
  /** Everything a pane that fills the canvas, or the side panel, leaves in view. */
  const frame = (id: string, rect: Rect) => ({
    id,
    free: free && expanded !== id,
    fills: expanded === id,
    hidden: id === MAIN_PANE ? away : panel.maximized,
    face: free ? (
      <>
        {isThreadPane(id) ? <CardStatus id={id} mainRef={props.threadRef} /> : null}
        <CardFace id={id} mainRef={props.threadRef} />
      </>
    ) : null,
    onMenu: id === MAIN_PANE && !free ? undefined : (event: MouseEvent) => openPaneMenu(event, id),
    style:
      expanded === id
        ? { ...boxStyle(WHOLE), ...shapeAt(WHOLE, docked), zIndex: EXPANDED_Z }
        : { ...boxStyle(rect), ...shapeAt(rect, docked) },
  });
  const mainFills = expanded === MAIN_PANE;
  const mainCanClose = free ? !panel.maximized : sideThread !== undefined && !panel.maximized;
  return (
    <div
      ref={rootRef}
      data-o8-canvas={split ? "" : undefined}
      data-o8-ground={split ? ground : undefined}
      data-o8-free={free ? "" : undefined}
      data-o8-gliding={free && gliding ? "" : undefined}
      className="relative flex min-h-0 min-w-0 flex-1 overflow-clip"
      style={CARD_SHAPE}
      {...(narrow ? {} : fileHandlers)}
    >
      <div
        ref={areaRef}
        aria-hidden
        data-o8-canvas-area=""
        className="pointer-events-none absolute inset-y-0 left-0"
        style={{ right: "var(--o8-dock, 0px)" }}
      />
      {split || mainKey === null ? <O8CanvasGround /> : null}
      {free ? (
        <O8FreeCanvas
          areaRef={areaRef}
          threadRef={props.threadRef}
          covered={covered || mainFills}
        />
      ) : null}
      <O8PaneBox
        {...frame(MAIN_PANE, mainRect)}
        kind="main"
        split={split}
        closes={mainCanClose && (free || expanded === null)}
        docked={docked}
        style={mainPaneStyle(mainFills ? WHOLE : mainRect, split, docked, mainFills, free)}
        controls={
          free && mainCanClose ? (
            <div className="pointer-events-auto absolute top-0 right-2 flex h-(--workspace-topbar-height) items-center">
              <PaneButtons id={MAIN_PANE} onClose={() => putChatAway(props.threadRef)} />
            </div>
          ) : null
        }
      >
        <TabDropContext value={narrow ? null : tabDrop}>{props.children}</TabDropContext>
      </O8PaneBox>
      {sidePanes.map(([id, rect]) => {
        const loose = free && expanded !== id;
        const place = {
          topLeft: !loose && (expanded === id || (rect.x === 0 && rect.y === 0)),
          topRight: !loose && !docked && (expanded === id || (touchesRight(rect) && rect.y === 0)),
          onClose: () => {
            putPanesAside([id]);
          },
        };
        const drag = {
          onMove: (point: { readonly x: number; readonly y: number }) => {
            if (expanded === null) holdPane(id, point);
          },
          onDrop: dropHeldPane,
          onCancel: releasePane,
        };
        if (isMediaPane(id)) {
          return (
            <O8PaneBox key={id} {...frame(id, rect)} kind="media">
              <O8MediaPane id={id} {...place} drag={drag} />
            </O8PaneBox>
          );
        }
        if (isCardPane(id)) {
          return (
            <O8PaneBox key={id} {...frame(id, rect)} kind="card">
              <O8CardPane
                id={id}
                mainKey={mainKey}
                visible={!panel.maximized && (expanded === null || expanded === id)}
                topLeft={place.topLeft}
                topRight={place.topRight}
                drag={drag}
              />
            </O8PaneBox>
          );
        }
        const threadRef = parseScopedThreadKey(id);
        return threadRef === null ? null : (
          <O8PaneBox key={id} {...frame(id, rect)} kind="thread">
            <O8SplitPane threadRef={threadRef} {...place} />
          </O8PaneBox>
        );
      })}
      {mainCanClose && !free && expanded === null ? (
        <div className="pointer-events-none absolute z-46" style={boxStyle(mainRect)}>
          <ClosePaneButton
            className={cn(
              "absolute top-0 right-2 h-(--workspace-topbar-height)",
              touchesRight(mainRect) && mainRect.y === 0 && !docked && WINDOW_CONTROLS_INSET_CLASS,
            )}
            onClose={closeMain}
          />
        </div>
      ) : null}
      {(panel.maximized || free || expanded !== null ? [] : dividers).map((divider) => (
        <SplitDivider
          key={[...divider.path, divider.index].join(".")}
          divider={divider}
          areaRef={areaRef}
          onResize={(fraction) => {
            const media = fitMedia();
            const at = media ? snapFraction(saved, divider, fraction, media) : fraction;
            setResized(resizeSplit(saved, divider.path, divider.index, at));
          }}
          onCommit={(fraction) => {
            setResized(null);
            if (fraction === null) return;
            const media = fitMedia();
            const at = media ? snapFraction(saved, divider, fraction, media) : fraction;
            setSplitLayout(resizeSplit(saved, divider.path, divider.index, at));
          }}
          onReset={() => {
            const media = fitMedia();
            const at = (media && fitFraction(saved, divider, media)) ?? 0.5;
            setSplitLayout(resizeSplit(saved, divider.path, divider.index, at));
          }}
        />
      ))}
      {expanded === null ? null : <LeaveFilled />}
      {narrow ? null : <UndoClosing mainKey={mainKey} />}
      {narrow ? null : <O8CanvasControl threadRef={props.threadRef} mainKey={mainKey} />}
      {narrow ? null : <O8LayoutsDialog mainKey={mainKey} />}
      {narrow ? null : (
        <SplitDropLayer
          workspaceRef={rootRef}
          areaRef={areaRef}
          saved={saved}
          mainKey={mainKey}
          preview={preview}
          slot={slot}
          free={free}
          onPreview={setPreview}
          onDrop={drop}
        />
      )}
    </div>
  );
}

/**
 * Puts a pane that fills the canvas back on Escape, unless what has the focus uses the key itself,
 * and when the chat under it is opened again.
 */
function LeaveFilled() {
  const router = useRouter();
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- opening the thread that is already open changes no route, so only the router says it happened
  useEffect(
    () =>
      router.subscribe("onBeforeLoad", ({ hrefChanged }) => {
        if (!hrefChanged) expandPane(null);
      }),
    [router],
  );
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- captured, since Escape would go on to stop the main chat, which cannot be seen
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      const target = event.target instanceof Element ? event.target : null;
      const field = target?.closest("input, textarea, [contenteditable=true]");
      const text =
        field instanceof HTMLElement && "value" in field ? field.value : field?.textContent;
      if (text || isTerminalFocused() || document.querySelector(ESCAPE_LAYER_SELECTOR)) return;
      event.preventDefault();
      event.stopPropagation();
      expandPane(null);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);
  return null;
}

const MODIFIER_KEYS = new Set(["Alt", "Control", "Meta", "Shift"]);

/** The app's undo key takes back a tidying and brings closed panes back, after the threads the sidebar offers to undo. */
function UndoClosing({ mainKey }: { readonly mainKey: string | null }) {
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    const { closings, tidy } = useClosings.getState();
    if (event.repeat || event.defaultPrevented || (closings.length === 0 && !tidy)) return;
    const command = resolveShortcutCommand(
      event,
      appAtomRegistry.get(primaryServerKeybindingsAtom),
      {
        matchCommand: (candidate) => candidate === "thread.undo",
        readContext: () => ({
          terminalFocus: isTerminalFocused(),
          previewFocus: isPreviewFocused(),
          editableFocus: isEditableFocused(event.target) && !useClosings.getState().claimsUndo,
        }),
      },
    );
    if (command !== "thread.undo") {
      if (!MODIFIER_KEYS.has(event.key)) releaseUndo();
      return;
    }
    if (useThreadUndoNotice.getState().notice !== null) return;
    if (document.querySelector(ESCAPE_LAYER_SELECTOR)) return;
    if (!undoTidy() && !bringBackClosed(mainKey)) return;
    event.preventDefault();
    event.stopPropagation();
  });
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- a window key listener, for as long as the canvas is shown
  useEffect(() => {
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("input", releaseUndo, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("input", releaseUndo, true);
    };
  }, []);
  return null;
}

/** Whether the main thread's side panel takes a column of the workspace, and whether it takes all. */
function useMainPanel(threadRef: ScopedThreadRef | null, mainKey: string | null) {
  const state = useRightPanelStore((store) =>
    selectThreadRightPanelState(store.byThreadKey, threadRef),
  );
  const sheet = useRightPanelSheetLayout();
  const animations = usePanelAnimationSettings();
  const maximized = state.isOpen && state.maximized === true;
  const { present } = usePanelPresence(
    state.isOpen && threadRef !== null,
    state,
    animations.active,
    mainKey,
    animations.durationMs,
  );
  return { docked: present && (!sheet || maximized), maximized };
}

/**
 * While docked, the main pane's box is the whole workspace, so its side panel lands on the right
 * edge, and o8Split.css puts its chat where the pane is.
 */
function mainPaneStyle(
  rect: Rect,
  split: boolean,
  docked: boolean,
  fills: boolean,
  free: boolean,
): CSSProperties {
  if (!split) return boxStyle(WHOLE);
  const loose = free && !fills;
  return {
    ...(docked ? { inset: 0 } : boxStyle(rect)),
    ...shapeAt(rect, docked),
    ...(fills ? { zIndex: EXPANDED_Z - 1 } : {}),
    "--o8-x": rect.x,
    "--o8-y": rect.y,
    "--o8-w": rect.w,
    "--o8-h": rect.h,
    ...(loose || rect.x > 0 || rect.y > 0
      ? { "--workspace-titlebar-content-left": "var(--workspace-gutter-start)" }
      : {}),
    ...(docked || (!loose && touchesRight(rect) && rect.y === 0)
      ? {}
      : { "--workspace-controls-right": "0.75rem" }),
  } as CSSProperties;
}

/** Keeps `--o8-dock` at the side panel's width, through its opening and resizing, without renders. */
function useDockWidth(
  workspaceRef: RefObject<HTMLDivElement | null>,
  docked: boolean,
  mainKey: string | null,
) {
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- follows the size of the side panel's element, which the chat owns and may mount late
  useLayoutEffect(() => {
    const workspace = workspaceRef.current;
    const main = workspace?.querySelector(":scope > [data-o8-split-main]");
    if (!docked || !workspace || !main) return;
    let panel: Element | null = null;
    let stopSize = () => {};
    const find = () => {
      const row = main.querySelector("[data-chat-column]")?.parentElement;
      const next = row?.querySelector(":scope > [data-preview-panel-mode]") ?? null;
      if (row && observed !== row) {
        observed = row;
        mounts.disconnect();
        mounts.observe(row, { childList: true });
      }
      if (next === panel) return;
      stopSize();
      panel = next;
      stopSize = next
        ? observeResize(next, () => {
            workspace.style.setProperty("--o8-dock", `${next.getBoundingClientRect().width}px`);
          })
        : () => {};
    };
    let observed: Element | null = null;
    const mounts = new MutationObserver(find);
    mounts.observe(main, { childList: true, subtree: true });
    find();
    return () => {
      mounts.disconnect();
      stopSize();
      workspace.style.removeProperty("--o8-dock");
    };
  }, [
    docked,
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Another thread can bring a new chat, with a new panel to follow.
    mainKey,
    workspaceRef,
  ]);
}

/** Slides panes to where a new layout puts them. Their size changes at once, so chats lay out once. */
function usePaneMotion(
  areaRef: RefObject<HTMLDivElement | null>,
  layout: LayoutNode,
  mainKey: string | null,
  enabled: boolean,
) {
  const lastRef = useRef<ReadonlyMap<string, Rect>>(new Map());
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- starts the slide from each pane's last place before the new one paints
  useLayoutEffect(() => {
    const last = lastRef.current;
    // By thread, so a pane that only becomes the main one stays put.
    const threadOf = (id: string) => (id === MAIN_PANE ? (mainKey ?? id) : id);
    const panes = new Map(
      [...measureLayout(layout).panes].map(([id, rect]) => [threadOf(id), rect] as const),
    );
    lastRef.current = panes;
    const area = areaRef.current;
    // Desktop pages float over their pane, and follow it only when it resizes or something scrolls.
    area?.dispatchEvent(new Event("scroll"));
    if (!enabled || !area?.parentElement || last.size === 0) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    for (const pane of area.parentElement.querySelectorAll<HTMLElement>(
      ":scope > [data-o8-pane]:not([data-o8-docked])",
    )) {
      // A desktop page cannot slide with its pane, so its card moves at once too.
      if (pane.querySelector("[data-o8-web-card]")) continue;
      const thread = threadOf(pane.dataset.o8Pane ?? "");
      const from = last.get(thread);
      const to = panes.get(thread);
      if (!from || !to || (from.x === to.x && from.y === to.y)) continue;
      const x = (from.x - to.x) * area.clientWidth;
      const y = (from.y - to.y) * area.clientHeight;
      pane.animate([{ transform: `translate(${x}px, ${y}px)` }, { transform: "none" }], {
        duration: SETTLE_MS,
        easing: "cubic-bezier(0.2, 0, 0, 1)",
      });
    }
  }, [areaRef, enabled, layout, mainKey]);
}

/** The box a pane dropped on the open canvas would get. */
function landingStyle({ id, at, kind }: DropPreview & { readonly at: Point }): CSSProperties {
  const { view } = useFreeCanvas.getState();
  const size = sizeOf(id, kind);
  const { x, y, w, h } = toScreen(view, {
    x: at.x - size.width / 2,
    y: at.y - 20,
    w: size.width,
    h: size.height,
  });
  return { left: x, top: y, width: w, height: h };
}

const measureComposers = (workspace: HTMLElement): ReadonlyArray<Rect> =>
  [
    ...workspace.querySelectorAll(
      "[data-o8-pane] :is([data-thread-context-drop], [data-symon-composer])",
    ),
  ].map((element) => {
    const rect = element.getBoundingClientRect();
    return { x: rect.x, y: rect.y, w: rect.width, h: rect.height };
  });

/**
 * Follows a thread dragged from the sidebar, the command palette or a pane's header. A message box
 * keeps its own drop, which attaches the thread to the message.
 */
function SplitDropLayer(props: {
  readonly workspaceRef: RefObject<HTMLDivElement | null>;
  readonly areaRef: RefObject<HTMLDivElement | null>;
  readonly saved: LayoutNode;
  readonly mainKey: string | null;
  readonly preview: DropPreview | null;
  readonly slot: Rect | undefined;
  readonly free: boolean;
  readonly onPreview: (preview: DropPreview | null) => void;
  readonly onDrop: (threads: ReadonlyArray<ScopedThreadRef>) => void;
}) {
  const { preview, slot } = props;
  const ghost = useThreadContextDragGhost();
  const layerRef = useRef<HTMLDivElement>(null);
  // Measured once a drag: later, a preview or the slide back from one has moved the message boxes.
  const composersRef = useRef<ReadonlyArray<Rect> | null>(null);

  const findPreview = (ghost: ThreadContextDragGhost | null): DropPreview | null => {
    const workspace = props.workspaceRef.current;
    const thread = ghost?.threads?.[0];
    const box = props.areaRef.current?.getBoundingClientRect();
    if (!workspace || !box || !ghost || !thread) {
      composersRef.current = null;
      return null;
    }
    const composers = composersRef.current ?? measureComposers(workspace);
    composersRef.current = composers;
    const key = scopedThreadKey(thread);
    const id = key === props.mainKey ? MAIN_PANE : key;
    const held = { id, x: ghost.x, y: ghost.y, box, composers };
    return props.free ? freePreviewAt(held) : previewAt({ ...held, saved: props.saved });
  };

  const update = useEffectEvent((moved: ThreadContextDragGhost | null) => {
    const next = findPreview(moved);
    if (!samePreview(preview, next)) props.onPreview(next);
  });
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- turns the dragged pointer into a drop preview, which needs the panes' measured boxes
  useEffect(() => update(ghost), [ghost]);

  const drop = useEffectEvent((event: Event) =>
    props.onDrop((event as CustomEvent<ReadonlyArray<ThreadContextDropRef>>).detail),
  );
  const previewing = preview !== null;
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- subscribes the drop layer to thread drops while it covers the workspace
  useEffect(() => {
    const layer = layerRef.current;
    if (!previewing || !layer) return;
    const listener = (event: Event) => drop(event);
    layer.addEventListener(THREAD_CONTEXT_DROP_EVENT, listener);
    return () => layer.removeEventListener(THREAD_CONTEXT_DROP_EVENT, listener);
  }, [previewing]);

  if (preview === null) return null;
  return (
    <div ref={layerRef} {...threadContextDropTargetProps()} className="absolute inset-0 z-50">
      {slot ? (
        <div
          className="absolute p-1.5"
          style={preview.at ? landingStyle({ ...preview, at: preview.at }) : boxStyle(slot)}
        >
          <div className="flex size-full items-center justify-center rounded-o8-card border border-primary/60 bg-accent/80 text-sm backdrop-blur-sm font-medium">
            {preview.zone !== "center" ? (
              <T>Opens here</T>
            ) : preview.id === MAIN_PANE || listPanes(props.saved).includes(preview.id) ? (
              <T>Swap places</T>
            ) : (
              <T>Replace this thread</T>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function SplitDivider(props: {
  readonly divider: Divider;
  readonly areaRef: RefObject<HTMLDivElement | null>;
  readonly onResize: (fraction: number) => void;
  /** Null when the drag was interrupted. */
  readonly onCommit: (fraction: number | null) => void;
  readonly onReset: () => void;
}) {
  const { divider } = props;
  const gt = useGT();
  const { pair } = divider;
  const row = divider.dir === "row";
  const fractionAt = (event: { readonly clientX: number; readonly clientY: number }) => {
    const box = props.areaRef.current?.getBoundingClientRect();
    if (!box) return divider.fraction;
    const length = row ? pair.w * box.width : pair.h * box.height;
    const from = row
      ? event.clientX - box.x - pair.x * box.width
      : event.clientY - box.y - pair.y * box.height;
    return catchQuarter(from / length, length);
  };
  const line = row
    ? { x: pair.x + pair.w * divider.fraction, y: pair.y, w: 0, h: pair.h }
    : { x: pair.x, y: pair.y + pair.h * divider.fraction, w: pair.w, h: 0 };
  const { width, height, ...at } = boxStyle(line);
  return (
    <div
      role="separator"
      aria-label={gt`Resize panes`}
      aria-orientation={row ? "vertical" : "horizontal"}
      aria-valuenow={Math.round(divider.fraction * 100)}
      tabIndex={0}
      className={cn(
        "absolute z-46 touch-none outline-none [-webkit-app-region:no-drag]",
        row ? "-ml-1 w-2 cursor-col-resize" : "-mt-1 h-2 cursor-row-resize",
      )}
      style={row ? { ...at, height } : { ...at, width }}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        const box = event.currentTarget.getBoundingClientRect();
        const along = row ? event.clientY - box.y : event.clientX - box.x;
        event.currentTarget.style.setProperty("--o8-grip-at", `${along}px`);
        if (event.currentTarget.hasPointerCapture(event.pointerId))
          props.onResize(fractionAt(event));
      }}
      onPointerUp={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId))
          props.onCommit(fractionAt(event));
      }}
      onPointerCancel={() => props.onCommit(null)}
      onDoubleClick={props.onReset}
      onKeyDown={(event) => {
        const step =
          event.key === (row ? "ArrowLeft" : "ArrowUp")
            ? -KEY_STEP
            : event.key === (row ? "ArrowRight" : "ArrowDown")
              ? KEY_STEP
              : 0;
        if (step === 0) return;
        event.preventDefault();
        props.onCommit(divider.fraction + step);
      }}
    >
      <div data-o8-grip={row ? "row" : "column"} />
    </div>
  );
}
