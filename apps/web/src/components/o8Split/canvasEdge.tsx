import { useGT } from "gt-react";
import {
  type CSSProperties,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
} from "react";

import { useMediaQuery } from "../../hooks/useMediaQuery";
import { type CanvasEdge, o8Look, o8LookActive, subscribeO8Look } from "../../o8Look";
import { useSidebar } from "../ui/sidebar";

/** Over how much of the screen a card fades out, once it is that far past the edge. */
const FADE = 110;
/** So close to the window's edge the pointer brings the list out, and so far beside it it may be. */
const REACH = 10;
const BESIDE = 24;
const LEAVE_MS = 300;
const WORKSPACE = "[data-slot=sidebar-wrapper]";
/** Somebody types in it, or a menu of it is open. */
const BUSY = ":has(input:focus, textarea:focus, [contenteditable=true]:focus, [data-popup-open])";
/** What a chat in the list shows about itself, beside the list. */
const HOVER_CARD = "[data-slot=tooltip-popup]";
/** The canvas's own controls, which stand beside the list while it is out. */
const CONTROL = "[data-o8-tuck]";
const BUSY_CONTROL = `${CONTROL}:is(:hover, [data-o8-tuck="held"], :has([aria-expanded="true"]))`;

/**
 * Where a card is cut by the canvas's left edge, and over how much of it it fades from there, both
 * in its own pixels. o8Split.css draws it. Null for a card that is not past the edge.
 */
export function pastEdge(x: number, width: number, zoom: number) {
  return x < 0 && x + width * zoom > 0 ? { cut: -x / zoom, soft: Math.min(-x, FADE) / zoom } : null;
}

export type EdgeStyle = CSSProperties & {
  readonly "--o8-cut"?: string;
  readonly "--o8-soft"?: string;
};
export const edgeStyle = (past: ReturnType<typeof pastEdge>): EdgeStyle =>
  past ? { "--o8-cut": `${past.cut}px`, "--o8-soft": `${past.soft}px` } : {};

export function useCanvasEdge(): CanvasEdge {
  const read = () => o8Look().edge;
  const edge = useSyncExternalStore(subscribeO8Look, read, read);
  // Without a mouse there is no going to the edge to bring the list back.
  const noMouse = useMediaQuery("(hover: none)");
  return edge === "away" && noMouse ? "fade" : edge;
}

export function useEdgeNames(): Readonly<Record<CanvasEdge, string>> {
  const gt = useGT();
  return {
    fade: gt`Fade out`,
    glass: gt`Under glass`,
    away: gt`Out of the way`,
  };
}

/** Gives the open canvas its left edge, for as long as it is shown. */
export function O8CanvasEdge() {
  const { open, isMobile, setDrawer } = useSidebar();
  const wanted = useCanvasEdge();
  // With the list closed the canvas ends at the window's own edge, as it does on the right.
  const edge = isMobile || !o8LookActive() || (wanted === "fade" && !open) ? null : wanted;
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- the list and the workspace are drawn outside the canvas
  useLayoutEffect(() => {
    if (edge === null) return;
    const root = document.documentElement;
    root.dataset.o8Edge = edge;
    if (edge === "away") setDrawer("in");
    return () => {
      delete root.dataset.o8Edge;
      setDrawer(null);
    };
  }, [edge, setDrawer]);
  return edge === "away" ? <ListDrawer /> : null;
}

/** Brings the list out when the pointer goes to the window's left edge, and puts it away after. */
function ListDrawer() {
  const { open, drawer, setDrawer } = useSidebar();
  const out = open && drawer === "out";
  /** Brought out by its key or its button, it waits until the pointer has been on it. */
  const visitedRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setInterval> | undefined>(undefined);
  const list = () => document.querySelector<HTMLElement>("[data-app-sidebar]");
  const stay = () => {
    clearInterval(timerRef.current);
    timerRef.current = undefined;
  };
  const bringOut = () => {
    visitedRef.current = true;
    setDrawer("out");
  };
  const putAway = useEffectEvent(() => {
    const inUse = `[data-sidebar-drag-state], ${BUSY_CONTROL}, ${HOVER_CARD}:hover`;
    if (out && (document.querySelector(inUse) || list()?.matches(BUSY))) return;
    stay();
    visitedRef.current = false;
    if (!out) return;
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && list()?.contains(focused)) focused.blur();
    setDrawer("in");
  });
  const leave = () => {
    if (out && visitedRef.current) timerRef.current ??= setInterval(putAway, LEAVE_MS);
  };
  const isBeside = ({ clientX, target }: PointerEvent) =>
    clientX <= (list()?.getBoundingClientRect().right ?? 0) + BESIDE ||
    (target instanceof Element && target.closest(`${CONTROL}, ${HOVER_CARD}`) !== null);
  const onMove = useEffectEvent((event: PointerEvent) => {
    if (event.pointerType !== "mouse" || !open) return;
    if (!out) {
      // Not behind a window like Settings, which lies outside the workspace.
      const inReach = event.clientX <= REACH && event.target instanceof Element;
      if (inReach && event.buttons === 0 && event.target.closest(WORKSPACE)) bringOut();
      return;
    }
    if (!isBeside(event)) return leave();
    visitedRef.current = true;
    stay();
  });
  const onDown = useEffectEvent((event: PointerEvent) => {
    if (!out || !(event.target instanceof Element) || event.target.closest(CONTROL)) return;
    if (event.target.closest("[data-o8-canvas]")) putAway();
  });
  const onFocus = useEffectEvent((event: FocusEvent) => {
    if (open && !out && event.target instanceof Node && list()?.contains(event.target)) bringOut();
  });
  const onLeaveWindow = useEffectEvent(leave);
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- the desktop's web pages are drawn outside the app's own tree
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.toggleAttribute("data-o8-list-out", out);
    return () => root.removeAttribute("data-o8-list-out");
  }, [out]);
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- follows the pointer and the focus all over the window
  useEffect(() => {
    const root = document.documentElement;
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("focusin", onFocus);
    root.addEventListener("pointerleave", onLeaveWindow);
    return () => {
      clearInterval(timerRef.current);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("focusin", onFocus);
      root.removeEventListener("pointerleave", onLeaveWindow);
    };
  }, []);
  return open ? <div aria-hidden data-o8-list-hint={out ? undefined : ""} /> : null;
}
