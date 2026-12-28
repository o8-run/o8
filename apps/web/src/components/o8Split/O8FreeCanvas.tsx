import type { ScopedThreadRef } from "@oper8/contracts/environment";
import { useGT } from "gt-react";
import { LayoutPanelLeftIcon, MaximizeIcon, PlusIcon } from "lucide-react";
import {
  type CSSProperties,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { useBrowserSurfaceStore } from "../../browser/browserSurfaceStore";
import { cn, isMacPlatform } from "../../lib/utils";
import { SymonMark } from "../o8/O8Wordmark";
import { useHasSymon } from "../symon/hasSymon";
import { Button } from "../ui/button";
import { Menu, MenuPopup, MenuTrigger } from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { toastManager } from "../ui/toast";
import { ArrangeRows, useCanvasFilePicker } from "./O8CanvasMenu";
import { AgentLines } from "./canvasAgents";
import { openSymon } from "./canvasCardActions";
import { useGround } from "./canvasGround";
import { useCanvasContextMenu } from "./canvasContextMenus";
import { isMediaPane, useMedia } from "./canvasMedia";
import { CanvasOpener, type OpenerSpot } from "./canvasOpener";
import { LabelLines, O8CanvasLabels } from "./O8CanvasLabels";
import { boundsOf, panView, zoomTo } from "./freeCanvas";
import {
  areaInView,
  cardsOn,
  centerOn,
  pointOnCanvas,
  resetZoom,
  settleBoxes,
  showEverything,
  shownRects,
} from "./freeCanvasActions";
import { keepFreeCanvas, moveView, useFreeCanvas } from "./freeCanvasStore";
import { canvasSize } from "./mediaPlacement";
import { OffScreenChats } from "./offScreenChats";
import { O8PickedCards } from "./O8PickedCards";
import { dropPicked, usePickBox, usePicked } from "./pickedCards";
import { MAIN_PANE, type Rect } from "./splitLayout";
import { useSplitLayoutStore } from "./splitLayoutStore";
import { releaseWebSurfaces, shapeWebSurfaces } from "./webSurfaces";

const DOTS = 22;
const ON_SOMETHING = "[data-o8-pane], [data-o8-chrome]";
const MAP = { width: 168, height: 104 };
const MAP_LINGER_MS = 2500;

function panBy(x: number, y: number): void {
  moveView(panView(useFreeCanvas.getState().view, { x, y }, shownRects(), canvasSize()));
}

/** Drags the canvas itself, or with Shift draws a box around cards. */
function usePan() {
  const heldRef = useRef<{ x: number; y: number } | null>(null);
  const box = usePickBox();
  const end = () => {
    box.onPointerUp();
    if (heldRef.current) keepFreeCanvas();
    heldRef.current = null;
  };
  return {
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      if (event.button !== 0 && event.button !== 1) return;
      if (event.shiftKey) return box.onPointerDown(event);
      dropPicked();
      event.preventDefault();
      // The press leaves a text box, as one on any empty space does.
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      event.currentTarget.setPointerCapture(event.pointerId);
      heldRef.current = { x: event.clientX, y: event.clientY };
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      box.onPointerMove(event);
      const held = heldRef.current;
      if (!held) return;
      panBy(event.clientX - held.x, event.clientY - held.y);
      heldRef.current = { x: event.clientX, y: event.clientY };
    },
    onPointerUp: end,
    onPointerCancel: end,
  };
}

/** The open canvas under the cards: its dots, which move with it, and everything that moves it. */
export function O8FreeCanvas(props: {
  readonly areaRef: RefObject<HTMLDivElement | null>;
  readonly threadRef: ScopedThreadRef | null;
  /** Whether a card fills the canvas, or the side panel does. */
  readonly covered: boolean;
}) {
  const { areaRef } = props;
  const view = useFreeCanvas((state) => state.view);
  const ground = useGround((state) => state.ground);
  const pan = usePan();
  const files = useCanvasFilePicker();
  const [opener, setOpener] = useState<OpenerSpot | null>(null);
  const openMenu = useCanvasContextMenu(props.threadRef, setOpener);
  const dots = DOTS * (view.zoom < 0.5 ? view.zoom * 2 : view.zoom);

  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- gives the panes of a stored layout their places once the canvas has a size
  useLayoutEffect(() => settleBoxes(), []);

  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- React's wheel listeners are passive, and a pinch must not zoom the whole app
  useEffect(() => {
    const canvas = areaRef.current?.parentElement;
    if (!canvas) return;
    let settle: ReturnType<typeof setTimeout> | undefined;
    const onWheel = (event: WheelEvent) => {
      const target = event.target as Element;
      if (target.closest("[data-preview-panel-mode='inline']") || !canvas.contains(target)) return;
      const zooming = event.ctrlKey || event.metaKey;
      if (!zooming && target.closest(ON_SOMETHING)) return;
      event.preventDefault();
      if (zooming) {
        const { view: from } = useFreeCanvas.getState();
        const box = canvas.getBoundingClientRect();
        const by = Math.exp(-Math.max(-60, Math.min(60, event.deltaY)) * 0.01);
        const at = { x: event.clientX - box.x, y: event.clientY - box.y };
        moveView(zoomTo(from, from.zoom * by, at));
      } else {
        const lines = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
        panBy(-event.deltaX * lines, -event.deltaY * lines);
      }
      clearTimeout(settle);
      settle = setTimeout(keepFreeCanvas, 300);
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      clearTimeout(settle);
      canvas.removeEventListener("wheel", onWheel);
    };
  }, [areaRef]);

  return (
    <>
      <div
        aria-hidden
        data-o8-backdrop=""
        data-o8-ground={ground}
        className="absolute inset-0 cursor-grab touch-none active:cursor-grabbing"
        style={
          {
            "--o8-cell": `${dots}px`,
            "--o8-at": `${view.x}px ${view.y}px`,
          } as CSSProperties
        }
        {...pan}
        onContextMenu={openMenu}
        onDoubleClick={(event) => {
          const canvas = event.currentTarget.getBoundingClientRect();
          const point = { x: event.clientX - canvas.x, y: event.clientY - canvas.y };
          setOpener({
            screen: { x: event.clientX, y: event.clientY },
            at: pointOnCanvas(point),
          });
        }}
      >
        {/* The window still moves by its top edge, wherever no card is. */}
        <div className="drag-region h-3" />
      </div>
      {files.input}
      <CanvasOpener
        spot={opener}
        threadRef={props.threadRef}
        pickFiles={files.pick}
        onClose={() => setOpener(null)}
      />
      <AgentLines threadRef={props.threadRef} />
      <LabelLines />
      {props.covered ? null : (
        <>
          <O8CanvasLabels />
          <O8PickedCards />
          <CanvasBar threadRef={props.threadRef} adding={opener !== null} onAdd={setOpener} />
          <div
            className="pointer-events-none absolute inset-y-0 left-0"
            style={{ right: "var(--o8-dock, 0px)" }}
          >
            <OffScreenChats threadRef={props.threadRef} />
          </div>
        </>
      )}
      <WebSurfaces areaRef={areaRef} />
    </>
  );
}

/** Keeps desktop pages on their cards, and behind what is in front of them. */
function WebSurfaces({ areaRef }: { readonly areaRef: RefObject<HTMLDivElement | null> }) {
  const state = useFreeCanvas();
  const layout = useSplitLayoutStore();
  const picked = usePicked();
  // A page can turn up after its card did, as it does when the app starts.
  const shownPages = useBrowserSurfaceStore((surfaces) =>
    Object.keys(surfaces.byTabId)
      .filter((tabId) => surfaces.byTabId[tabId]?.visible)
      .join(),
  );
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- desktop pages are drawn outside their cards, and follow only a resize or a scroll
  useLayoutEffect(() => {
    const area = areaRef.current;
    if (!area) return;
    area.dispatchEvent(new Event("scroll"));
    shapeWebSurfaces(area);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Every change of the canvas or of what is on it can move a page or uncover it.
  }, [areaRef, layout, picked, shownPages, state]);
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- gives the pages their whole shape back when the canvas closes
  useEffect(() => releaseWebSurfaces, []);
  return null;
}

function ToolButton(props: {
  readonly label: string;
  readonly onClick: (event: MouseEvent<HTMLElement>) => void;
  readonly onPointerDown?: () => void;
  readonly children: ReactNode;
}) {
  return (
    <SharedTooltipTrigger
      render={
        <Button
          variant="ghost-muted"
          size="icon-sm"
          aria-label={props.label}
          onClick={props.onClick}
          onPointerDown={props.onPointerDown}
        >
          {props.children}
        </Button>
      }
      label={props.label}
      side="right"
    />
  );
}

/** Shows the map while the view moves, and puts it away a moment after. */
function useMapAwake() {
  const [awake, setAwake] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const wake = () => {
    setAwake(true);
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setAwake(false), MAP_LINGER_MS);
  };
  const onView = useEffectEvent(wake);
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- follows the view, which moves without a render of the bar
  useEffect(() => {
    const stop = useFreeCanvas.subscribe((state, last) => {
      if (state.view !== last.view) onView();
    });
    return () => {
      clearTimeout(timerRef.current);
      stop();
    };
  }, []);
  return { awake, wake };
}

/** The canvas's one bar: add, Symon, arrange, and find the way back. It never changes. */
function CanvasBar(props: {
  readonly threadRef: ScopedThreadRef | null;
  readonly adding: boolean;
  readonly onAdd: (spot: OpenerSpot) => void;
}) {
  const gt = useGT();
  /** A press closes the list, and the click after it must not open it again. */
  const wasAddingRef = useRef(false);
  const hasSymon = useHasSymon();
  const zoom = useFreeCanvas((state) => state.view.zoom);
  const { awake, wake } = useMapAwake();
  const zoomKey = isMacPlatform(navigator.platform) ? "\u2318" : "Ctrl";
  return (
    <>
      <div
        role="toolbar"
        aria-label={gt`Canvas`}
        aria-orientation="vertical"
        data-o8-chrome=""
        className="absolute top-1/2 left-2 z-40 flex -translate-y-1/2 flex-col items-center gap-0.5 rounded-xl border bg-popover p-1 text-popover-foreground shadow-md [-webkit-app-region:no-drag]"
      >
        <ToolButton
          label={gt`Add to canvas`}
          onPointerDown={() => {
            wasAddingRef.current = props.adding;
          }}
          onClick={(event) => {
            if (wasAddingRef.current && event.detail > 0) return;
            const { right, top } = event.currentTarget.getBoundingClientRect();
            props.onAdd({ screen: { x: right + 8, y: top - 8 }, at: null });
          }}
        >
          <PlusIcon />
        </ToolButton>
        {hasSymon ? (
          <ToolButton
            label={gt`Symon`}
            onClick={() => {
              if (!openSymon())
                toastManager.add({ type: "error", title: gt`The workspace is full` });
            }}
          >
            <SymonMark />
          </ToolButton>
        ) : null}
        <Menu>
          <SharedTooltipTrigger
            render={
              <MenuTrigger
                render={
                  <Button
                    variant="ghost-muted"
                    size="icon-sm"
                    aria-label={gt`Arrange the canvas`}
                  />
                }
              >
                <LayoutPanelLeftIcon />
              </MenuTrigger>
            }
            label={gt`Arrange the canvas`}
            side="right"
          />
          <MenuPopup side="right" align="start" sideOffset={15}>
            <ArrangeRows threadRef={props.threadRef} />
          </MenuPopup>
        </Menu>
        <div className="my-0.5 h-px w-5 bg-border" />
        <SharedTooltipTrigger
          render={
            <Button
              variant="ghost-muted"
              size="xs"
              className="w-10"
              aria-label={gt`Back to full size`}
              onClick={resetZoom}
              onPointerEnter={wake}
            >
              {`${Math.round(zoom * 100)}%`}
            </Button>
          }
          label={gt`Back to full size. ${{ key: zoomKey }} and scroll zooms.`}
          side="right"
        />
        <ToolButton label={gt`Show everything`} onClick={showEverything}>
          <MaximizeIcon />
        </ToolButton>
      </div>
      <div
        data-o8-chrome={awake ? "" : undefined}
        className={cn(
          "absolute bottom-2 left-2 z-40 rounded-xl border bg-popover shadow-md transition-opacity duration-150",
          awake ? "opacity-100" : "pointer-events-none opacity-0",
        )}
      >
        <CanvasMap label={gt`Canvas map`} />
      </div>
    </>
  );
}

/** Every card, small, with a frame around the part on screen. Dragging in it moves the view. */
function CanvasMap({ label }: { readonly label: string }) {
  const canvas = useFreeCanvas();
  const root = useSplitLayoutStore((state) => state.root);
  /** The map as it was when a drag began, since it is drawn anew as the view moves. */
  const heldRef = useRef<{ x: number; y: number; scale: number } | null>(null);
  const cards = cardsOn(canvas, root);
  const shown = areaInView(canvas.view);
  const bounds = boundsOf([...cards.map(([, box]) => box), shown]) ?? shown;
  const pad = 8;
  const scale = Math.min((MAP.width - 2 * pad) / bounds.w, (MAP.height - 2 * pad) / bounds.h);
  const left = (MAP.width - bounds.w * scale) / 2;
  const top = (MAP.height - bounds.h * scale) / 2;
  const place = (box: Rect) => ({
    left: left + (box.x - bounds.x) * scale,
    top: top + (box.y - bounds.y) * scale,
    width: box.w * scale,
    height: box.h * scale,
  });
  const go = (event: PointerEvent<HTMLElement>) => {
    const held = heldRef.current;
    if (!held) return;
    const box = event.currentTarget.getBoundingClientRect();
    centerOn({
      x: held.x + (event.clientX - box.x) / held.scale,
      y: held.y + (event.clientY - box.y) / held.scale,
    });
  };
  const end = () => {
    if (heldRef.current) keepFreeCanvas();
    heldRef.current = null;
  };
  return (
    <div
      role="img"
      aria-label={label}
      className="relative cursor-pointer touch-none overflow-hidden rounded-xl"
      style={MAP}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        heldRef.current = { x: bounds.x - left / scale, y: bounds.y - top / scale, scale };
        go(event);
      }}
      onPointerMove={go}
      onPointerUp={end}
      onPointerCancel={end}
    >
      {cards.map(([id, box]) => (
        <div
          key={id}
          className={cn(
            "absolute overflow-hidden rounded-xs",
            id === MAIN_PANE ? "bg-foreground/70" : "bg-muted-foreground/40",
          )}
          style={place(box)}
        >
          {isMediaPane(id) ? <MapPhoto id={id} /> : null}
        </div>
      ))}
      <div className="absolute rounded-xs border border-foreground/60" style={place(shown)} />
    </div>
  );
}

function MapPhoto({ id }: { readonly id: string }) {
  const media = useMedia(id);
  return media?.kind === "image" ? (
    <img src={media.src} alt="" draggable={false} className="size-full object-cover" />
  ) : null;
}
