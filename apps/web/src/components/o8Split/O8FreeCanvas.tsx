import type { ScopedThreadRef } from "@oper8/contracts/environment";
import { useGT } from "gt-react";
import { LayoutPanelLeftIcon, PlusIcon } from "lucide-react";
import {
  type CSSProperties,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { useBrowserSurfaceStore } from "../../browser/browserSurfaceStore";
import { isMacPlatform } from "../../lib/utils";
import { SymonMark } from "../o8/O8Wordmark";
import { useHasSymon } from "../symon/hasSymon";
import { Button } from "../ui/button";
import { Menu, MenuPopup, MenuTrigger } from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { useSidebar } from "../ui/sidebar";
import { toastManager } from "../ui/toast";
import { ArrangeRows, useCanvasFilePicker } from "./O8CanvasMenu";
import { AgentLines } from "./canvasAgents";
import { openSymon } from "./canvasCardActions";
import { useCanvasTour } from "./canvasTour";
import { useGround } from "./canvasGround";
import { useCanvasContextMenu } from "./canvasContextMenus";
import { O8CanvasEdge, useCanvasEdge } from "./canvasEdge";
import { CanvasOpener, type OpenerSpot } from "./canvasOpener";
import { LabelLines, O8CanvasLabels } from "./O8CanvasLabels";
import { zoomTo } from "./freeCanvas";
import { middle, panBy, pointOnCanvas, resetZoom, settleBoxes } from "./freeCanvasActions";
import { keepFreeCanvas, moveView, useFreeCanvas } from "./freeCanvasStore";
import { leanToPointer } from "./leanToPointer";
import { OffScreenChats } from "./offScreenChats";
import { O8CanvasTour } from "./O8CanvasTour";
import { O8NavBall, useNavBall } from "./O8NavBall";
import { O8PickedCards } from "./O8PickedCards";
import { dropPicked, usePickBox, usePicked } from "./pickedCards";
import { useSplitLayoutStore } from "./splitLayoutStore";
import { TuckAway, useTuckAway } from "./tuckAway";
import { releaseWebSurfaces, shapeWebSurfaces } from "./webSurfaces";
import { useWindowFit } from "./windowFit";

const DOTS = 22;
/** How far from the bar's place it comes back, and over a card, which is in use. */
const NEAR_BAR = 110;
const NEAR_BAR_ON_CARD = 28;
const BESIDE_BAR = 170;
const ON_SOMETHING = "[data-o8-pane], [data-o8-chrome]";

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
  const touring = useCanvasTour((state) => state.at);
  const edge = useCanvasEdge();
  const { drawer } = useSidebar();
  const ball = useNavBall(touring !== null);
  const bar = useTuckAway({
    held: opener !== null || touring !== null,
    near: ({ left, middle, onCard }) =>
      middle < BESIDE_BAR && left < (onCard ? NEAR_BAR_ON_CARD : NEAR_BAR),
  });
  const dots = DOTS * (view.zoom < 0.5 ? view.zoom * 2 : view.zoom);

  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- gives the panes of a stored layout their places once the canvas has a size
  useLayoutEffect(() => settleBoxes(), []);
  useWindowFit();

  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- React's wheel listeners are passive, and a pinch must not zoom the whole app
  useEffect(() => {
    const canvas = areaRef.current?.parentElement;
    if (!canvas) return;
    let settle: ReturnType<typeof setTimeout> | undefined;
    const onWheel = (event: WheelEvent) => {
      const target = event.target as Element;
      if (target.closest("[data-preview-panel-mode='inline']") || !canvas.contains(target)) return;
      const onBall = target.closest("[data-o8-nav-ball]") !== null;
      const pinching = event.ctrlKey || event.metaKey;
      const zooming = pinching || onBall;
      if (!zooming && target.closest(ON_SOMETHING)) return;
      event.preventDefault();
      if (zooming) {
        const { view: from } = useFreeCanvas.getState();
        const box = canvas.getBoundingClientRect();
        const by = pinching
          ? Math.exp(-Math.max(-60, Math.min(60, event.deltaY)) * 0.01)
          : Math.exp(-Math.max(-120, Math.min(120, event.deltaY)) * 0.0022);
        const at = onBall ? middle() : { x: event.clientX - box.x, y: event.clientY - box.y };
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
          <O8CanvasEdge />
          <O8CanvasLabels />
          <O8PickedCards />
          <TuckAway tuck={bar} className="top-1/2 left-2 -translate-y-1/2">
            <CanvasBar
              threadRef={props.threadRef}
              adding={opener !== null}
              onAdd={setOpener}
              onZoomHover={ball.wake}
            />
          </TuckAway>
          <O8NavBall tuck={ball} />
          <div
            className="pointer-events-none absolute inset-y-0"
            style={{ left: "var(--o8-list-over, 0px)", right: "var(--o8-dock, 0px)" }}
          >
            <OffScreenChats threadRef={props.threadRef} />
          </div>
          <O8CanvasTour areaRef={areaRef} threadRef={props.threadRef} />
        </>
      )}
      <WebSurfaces
        areaRef={areaRef}
        controls={`${ball.awake} ${bar.awake} ${touring} ${edge} ${drawer}`}
      />
    </>
  );
}

/** Keeps desktop pages on their cards, and behind what is in front of them. */
function WebSurfaces(props: {
  readonly areaRef: RefObject<HTMLDivElement | null>;
  /** Changes whenever a control comes or goes, and with the canvas's left edge. */
  readonly controls: string;
}) {
  const { areaRef, controls } = props;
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
  }, [areaRef, controls, layout, picked, shownPages, state]);
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- gives the pages their whole shape back when the canvas closes
  useEffect(() => releaseWebSurfaces, []);
  return null;
}

function ToolButton(props: {
  readonly label: string;
  readonly tour?: string;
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
          data-o8-tour={props.tour}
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

/** The canvas's one bar: add, Symon, arrange, and back to full size. It never changes. */
function CanvasBar(props: {
  readonly threadRef: ScopedThreadRef | null;
  readonly adding: boolean;
  readonly onAdd: (spot: OpenerSpot) => void;
  readonly onZoomHover: () => void;
}) {
  const gt = useGT();
  /** A press closes the list, and the click after it must not open it again. */
  const wasAddingRef = useRef(false);
  const hasSymon = useHasSymon();
  const zoom = useFreeCanvas((state) => state.view.zoom);
  const zoomKey = isMacPlatform(navigator.platform) ? "\u2318" : "Ctrl";
  return (
    <div
      ref={leanToPointer}
      role="toolbar"
      aria-label={gt`Canvas`}
      aria-orientation="vertical"
      className="flex flex-col items-center gap-0.5 rounded-xl border bg-popover p-1 text-popover-foreground shadow-md"
    >
      <ToolButton
        label={gt`Add to canvas`}
        tour="add"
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
            if (!openSymon()) toastManager.add({ type: "error", title: gt`The workspace is full` });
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
                  data-o8-tour="arrange"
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
            onPointerEnter={props.onZoomHover}
          >
            {`${Math.round(zoom * 100)}%`}
          </Button>
        }
        label={gt`Back to full size. ${{ key: zoomKey }} and scroll zooms.`}
        side="right"
      />
    </div>
  );
}
