import {
  type CSSProperties,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  useRef,
} from "react";

import { cn } from "../../lib/utils";
import { type EdgeStyle, edgeStyle, pastEdge } from "./canvasEdge";
import { TOOLBARS, useCardStore } from "./canvasCards";
import { isMediaPane, mediaAspect } from "./canvasMedia";
import { noteLeft, noteTyping, useCardStep } from "./cardSteps";
import { cornerLine } from "./corners";
import { type Handle, boxUnder, resizeBox, snapMove, toScreen } from "./freeCanvas";
import {
  CORNER_GAP,
  LEAST,
  LEAST_MEDIA,
  cornerSize,
  pointOnCanvas,
  shownBoxes,
} from "./freeCanvasActions";
import { keepFreeCanvas, moveBox, raise, useFreeCanvas } from "./freeCanvasStore";
import { useStackDrop } from "./mediaStacks";
import { dropPicked, heldWith, moveGroup, togglePicked, usePicked } from "./pickedCards";
import type { Rect } from "./splitLayout";
import { stackPanes } from "./stackActions";

const DRAG_DISTANCE = 4;
const HOLD = "[data-o8-handle], [data-chat-header]";
const CONTROLS =
  "button, a, input, textarea, select, video, [role=button], [role=menuitem], [contenteditable=true]";
const FIELDS = "a, input, textarea, [contenteditable=true]";
const FACE = "[data-o8-face]";
const GRIP = "[data-o8-grip]";
/** Taken off the top of a card without a toolbar, so every card's name has the same room. */
const TOOLBAR = 46;
const HANDLES: ReadonlyArray<Handle> = [
  { x: 0, y: -1 },
  { x: 0, y: 1 },
  { x: -1, y: 0 },
  { x: 1, y: 0 },
  { x: -1, y: -1 },
  { x: 1, y: -1 },
  { x: -1, y: 1 },
  { x: 1, y: 1 },
];

function holdOver(held: string, onto: string | null): void {
  if (useStackDrop.getState().onto !== onto)
    useStackDrop.setState({ held: onto === null ? null : held, onto });
}

/** Dragged out of the corner, a card is its own size again, held by the middle of its header. */
function outOfCorner(event: PointerEvent<HTMLElement>, box: Rect): Rect {
  const canvas = event.currentTarget.parentElement?.getBoundingClientRect();
  const at = pointOnCanvas({
    x: event.clientX - (canvas?.x ?? 0),
    y: event.clientY - (canvas?.y ?? 0),
  });
  return { ...box, x: at.x - box.w / 2, y: at.y - 20 };
}

interface Held {
  x: number;
  y: number;
  box: Rect;
  /** Where everything that moves with it was, itself included. */
  group: ReturnType<typeof heldWith>;
  moved: boolean;
}

/** In front of every card, and behind the desktop's web pages, which are drawn over the window at 30. */
const CORNER_Z = 29;

function cornerStyle(id: string, box: Rect): CSSProperties {
  return {
    right: `calc(var(--o8-dock, 0px) + ${CORNER_GAP}px)`,
    bottom: CORNER_GAP,
    ...cornerSize(id, box),
    zIndex: CORNER_Z,
    "--o8-zoom": 1,
  } as CSSProperties;
}

/** A card's own place on the open canvas, as the screen shows it. */
function useCardStyle(id: string, free: boolean): EdgeStyle | null {
  const box = useFreeCanvas((state) => (free ? state.boxes[id] : undefined));
  const view = useFreeCanvas((state) => (free ? state.view : null));
  const depth = useFreeCanvas((state) => (free ? state.order.indexOf(id) + 1 : 0));
  const cornered = useFreeCanvas((state) => state.cornered === id);
  if (!box || !view) return null;
  if (cornered) return cornerStyle(id, box);
  const { x, y } = toScreen(view, box);
  return {
    left: 0,
    top: 0,
    width: box.w,
    height: box.h,
    transform: `translate(${x}px, ${y}px) scale(${view.zoom})`,
    transformOrigin: "0 0",
    zIndex: depth,
    "--o8-zoom": view.zoom,
    "--o8-right": `${x + box.w * view.zoom}px`,
    "--o8-lower": Math.max(0.5, 1 - TOOLBAR / (box.h - TOOLBAR)),
    ...edgeStyle(pastEdge(x, box.w, view.zoom)),
  } as EdgeStyle;
}

/**
 * The box a pane sits in, tiled or loose. It is one element in both, so a chat keeps its place and
 * a terminal its shell when the workspace changes from one to the other.
 */
export function O8PaneBox(props: {
  readonly id: string;
  readonly kind: "main" | "thread" | "media" | "card";
  /** On the open canvas, and not filling it. */
  readonly free: boolean;
  /** The main chat with its side panel docked: the box is the whole workspace, its chat is the card. */
  readonly docked?: boolean;
  /** Whether the main pane shares the workspace. */
  readonly split?: boolean;
  /** Its close button is over the chat's header, which leaves room for it. */
  readonly closes?: boolean;
  readonly hidden: boolean;
  /** Over everything else on the canvas. */
  readonly fills: boolean;
  /** Where it is while the workspace is tiled, or while it fills the canvas. */
  readonly style: CSSProperties;
  readonly children: ReactNode;
  readonly controls?: ReactNode;
  /** Covers the card while it is too small to read. */
  readonly face?: ReactNode;
  /** Opens the pane's menu, for a right-click where the pane can be held. */
  readonly onMenu?: ((event: MouseEvent<HTMLElement>) => void) | undefined;
}) {
  const { id, kind, free, docked = false } = props;
  const card = useCardStyle(id, free);
  const cornered = useFreeCanvas((state) => state.cornered === id);
  const picked = usePicked((state) => free && state.ids.includes(id));
  const step = useCardStep(id, kind === "card");
  const plain = useCardStore((state) => !TOOLBARS.has(state.cards[id]?.tool.kind));
  const heldRef = useRef<Held | null>(null);
  const draggedRef = useRef(false);

  const onPointerDownCapture = (event: PointerEvent<HTMLElement>) => {
    draggedRef.current = false;
    const target = event.target as Element;
    // A menu opened from the card is in its React tree, but not in its box.
    if (!free || !event.currentTarget.contains(target)) return;
    if (docked && target.closest("[data-preview-panel-mode]")) return;
    raise(id, target.closest(`${FACE}, ${GRIP}`) === null);
    const handle = target.closest(HOLD);
    if (event.shiftKey && event.button === 0 && handle && !cornered && !target.closest(CONTROLS)) {
      event.stopPropagation();
      event.preventDefault();
      draggedRef.current = true;
      return togglePicked(id);
    }
    // A press on one of the picked cards is about all of them, any other press is not.
    if (!handle || !picked) dropPicked();
    if (!event.isPrimary || event.button !== 0 || !handle || target.closest(CONTROLS)) return;
    const box = useFreeCanvas.getState().boxes[id];
    if (!box) return;
    event.stopPropagation();
    // A quick drag is off the card at its first step. What was pressed holds on, so a click stays one.
    target.setPointerCapture(event.pointerId);
    heldRef.current = {
      x: event.clientX,
      y: event.clientY,
      box,
      group: heldWith(id),
      moved: false,
    };
  };
  const onPointerMove = (event: PointerEvent<HTMLElement>) => {
    const held = heldRef.current;
    if (!held) return;
    const x = event.clientX - held.x;
    const y = event.clientY - held.y;
    if (!held.moved) {
      if (Math.hypot(x, y) < DRAG_DISTANCE) return;
      held.moved = true;
      if (useFreeCanvas.getState().cornered === id) {
        held.box = outOfCorner(event, held.box);
        held.x = event.clientX;
        held.y = event.clientY;
        held.group = { boxes: { [id]: held.box }, labels: {} };
        useFreeCanvas.setState({ cornered: null });
        return moveBox(id, held.box);
      }
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    const { view } = useFreeCanvas.getState();
    const others = shownBoxes().filter(([other]) => other !== id && !(other in held.group.boxes));
    const moved = { ...held.box, x: held.box.x + x / view.zoom, y: held.box.y + y / view.zoom };
    const loose = event.metaKey || event.ctrlKey;
    const onto =
      kind === "media" && !loose && !picked
        ? boxUnder(
            moved,
            others.filter(([other]) => isMediaPane(other)),
          )
        : undefined;
    holdOver(id, onto ?? null);
    const boxes = others.map(([, box]) => box);
    const to = loose || onto ? moved : snapMove(moved, boxes, view.zoom);
    moveGroup(held.group, { x: to.x - held.box.x, y: to.y - held.box.y });
  };
  const end = (event: PointerEvent<HTMLElement>) => {
    const held = heldRef.current;
    heldRef.current = null;
    const { held: photo, onto } = useStackDrop.getState();
    if (photo === id) {
      holdOver(id, null);
      if (onto !== null && event.type === "pointerup") return stackPanes(id, onto);
    }
    if (!held?.moved) {
      if (held) dropPicked();
      return;
    }
    draggedRef.current = true;
    keepFreeCanvas();
  };
  const onClickCapture = (event: MouseEvent<HTMLElement>) => {
    if (!free) return;
    const target = event.target as Element;
    // Pressing a card's header only brings it forward: here it does not change the main thread.
    const onHeader =
      kind !== "main" && target.closest(HOLD) && !target.closest(CONTROLS) && !target.closest(FACE);
    if (draggedRef.current || onHeader) event.stopPropagation();
    draggedRef.current = false;
  };

  return (
    <div
      data-o8-pane={id}
      data-o8-split-main={props.split ? "" : undefined}
      data-o8-docked={docked ? "" : undefined}
      data-o8-closes={props.closes ? "" : undefined}
      data-o8-picked={picked ? "" : undefined}
      data-o8-fills={props.fills ? "" : undefined}
      data-o8-media={kind === "media" ? "" : undefined}
      data-o8-card={kind === "card" ? "" : undefined}
      data-o8-bare={kind === "card" && step === "bare" ? "" : undefined}
      data-o8-lowered={kind === "card" && plain && step === "live" ? "" : undefined}
      data-o8-past-edge={card?.["--o8-cut"] ? "" : undefined}
      className={cn(
        "absolute flex min-h-0 min-w-0",
        kind === "main" && "flex-col",
        props.hidden && "invisible",
      )}
      inert={props.hidden}
      style={
        docked && card
          ? dockedStyle(props.style, card)
          : card
            ? { ...vars(props.style), ...card }
            : props.style
      }
      onPointerDownCapture={onPointerDownCapture}
      onPointerMove={onPointerMove}
      onPointerUp={end}
      onPointerCancel={end}
      onClickCapture={onClickCapture}
      onFocus={() => noteTyping(id)}
      onInput={() => noteTyping(id)}
      onBlur={(event) => noteLeft(id, event.currentTarget)}
      onKeyUp={(event) => {
        // The keyboard moved into the card, which is as good as a press on it.
        if (free && event.key === "Tab" && event.currentTarget.contains(event.target as Element))
          raise(id);
      }}
      onContextMenu={(event) => {
        const target = event.target as Element;
        if (event.defaultPrevented || !event.currentTarget.contains(target)) return;
        if (target.closest(HOLD) && !target.closest(FIELDS)) props.onMenu?.(event);
      }}
    >
      {props.children}
      {card && !props.hidden ? (
        <div
          data-o8-grips=""
          className="pointer-events-none absolute"
          style={docked ? card : { inset: 0 }}
        >
          {props.controls}
          {props.face}
          {cornered
            ? null
            : HANDLES.map((handle) => (
                <ResizeGrip key={`${handle.x}:${handle.y}`} id={id} handle={handle} />
              ))}
        </div>
      ) : (
        props.controls
      )}
    </div>
  );
}

/** Only what the main pane's style tells the chat in it. */
const vars = (style: CSSProperties): CSSProperties =>
  Object.fromEntries(Object.entries(style).filter(([name]) => name.startsWith("--")));

/** The main pane is the whole workspace here, and o8Split.css puts its chat in the card's place. */
const dockedStyle = (style: CSSProperties, card: EdgeStyle) =>
  ({
    ...style,
    zIndex: card.zIndex,
    "--o8-card-width": `${card.width}px`,
    "--o8-card-height": `${card.height}px`,
    "--o8-card-place": card.transform,
    "--o8-card-cut": card["--o8-cut"],
    "--o8-card-soft": card["--o8-soft"],
  }) as CSSProperties;

/** All in screen pixels: how far a grip reaches outside its card and into it, and along a corner's two sides. */
const OUT = 10;
const IN = 4;
const CORNER = 48;
/** The mark hangs this far off the card. */
const MARK = { gap: 4, width: 5, bar: 48 };

function gripStyle({ x, y }: Handle, zoom: number): CSSProperties {
  const out = OUT / zoom;
  const size = (OUT + IN) / zoom;
  const corner = CORNER / zoom;
  const along = corner - out;
  return {
    ...(x === 0
      ? { left: along, right: along }
      : { [x === -1 ? "left" : "right"]: -out, width: y === 0 ? size : corner }),
    ...(y === 0
      ? { top: along, bottom: along }
      : { [y === -1 ? "top" : "bottom"]: -out, height: x === 0 ? size : corner }),
    cursor: x === 0 ? "ns-resize" : y === 0 ? "ew-resize" : x === y ? "nwse-resize" : "nesw-resize",
  };
}

/** A corner grip keeps to the corner's two sides, so what is inside the card there still gets its clicks. */
function cornerGrip({ x, y }: Handle): CSSProperties {
  const reach = `${((OUT + IN) / CORNER) * 100}%`;
  const bend = `${((OUT + IN * 3) / CORNER) * 100}%`;
  const at = (along: string, across: string) =>
    `${x === -1 ? along : `calc(100% - ${along})`} ${y === -1 ? across : `calc(100% - ${across})`}`;
  const points = [
    at("0%", "0%"),
    at("100%", "0%"),
    at("100%", reach),
    at(bend, reach),
    at(reach, bend),
    at(reach, "100%"),
    at("0%", "100%"),
  ];
  return { clipPath: `polygon(${points.join(", ")})` };
}

/** Shows which edge or corner the pointer has: a bracket around the corner, or a bar beside the edge. */
function GripMark({ handle: { x, y }, zoom }: { readonly handle: Handle; readonly zoom: number }) {
  const { gap, width, bar } = MARK;
  const from = (OUT - gap - width) / zoom;
  const place = {
    ...(x === 0 ? {} : { [x === -1 ? "left" : "right"]: from }),
    ...(y === 0 ? {} : { [y === -1 ? "top" : "bottom"]: from }),
  };
  const look =
    "pointer-events-none absolute text-foreground/60 opacity-0 transition-opacity duration-150 group-hover/grip:opacity-100 group-active/grip:text-primary group-active/grip:opacity-100";
  if (x === 0 || y === 0)
    return (
      <span
        className={cn(
          look,
          "rounded-full bg-current",
          x === 0 ? "inset-x-0 mx-auto" : "inset-y-0 my-auto",
        )}
        style={{
          ...place,
          width: (x === 0 ? bar : width) / zoom,
          height: (x === 0 ? width : bar) / zoom,
          maxWidth: x === 0 ? "60%" : undefined,
          maxHeight: x === 0 ? undefined : "60%",
        }}
      />
    );
  const { size, path } = cornerLine(zoom, width);
  return (
    <svg
      className={look}
      viewBox={`0 0 ${size} ${size}`}
      fill="none"
      style={{
        ...place,
        width: size / zoom,
        height: size / zoom,
        maxWidth: "none",
        transform: `scale(${x}, ${y})`,
      }}
    >
      <path d={path} stroke="currentColor" strokeWidth={width} strokeLinecap="round" />
    </svg>
  );
}

function ResizeGrip({ id, handle }: { readonly id: string; readonly handle: Handle }) {
  const zoom = useFreeCanvas((state) => state.view.zoom);
  const heldRef = useRef<Pick<Held, "x" | "y" | "box"> | null>(null);
  const end = () => {
    if (heldRef.current) keepFreeCanvas();
    heldRef.current = null;
  };
  return (
    <div
      aria-hidden
      data-o8-grip={`${handle.x},${handle.y}`}
      className="group/grip pointer-events-auto absolute touch-none [-webkit-app-region:no-drag]"
      style={{
        ...gripStyle(handle, zoom),
        ...(handle.x === 0 || handle.y === 0 ? {} : cornerGrip(handle)),
      }}
      onPointerDown={(event) => {
        const box = useFreeCanvas.getState().boxes[id];
        if (!event.isPrimary || event.button !== 0 || !box) return;
        event.preventDefault();
        event.stopPropagation();
        event.currentTarget.setPointerCapture(event.pointerId);
        heldRef.current = { x: event.clientX, y: event.clientY, box };
      }}
      onPointerMove={(event) => {
        const held = heldRef.current;
        if (!held) return;
        const by = { x: (event.clientX - held.x) / zoom, y: (event.clientY - held.y) / zoom };
        // Being sized is not being used: a card made small steps down on the way.
        useFreeCanvas.setState({ passed: id });
        const media = isMediaPane(id);
        moveBox(
          id,
          resizeBox(
            held.box,
            handle,
            by,
            media ? LEAST_MEDIA : LEAST,
            media ? mediaAspect(id) : undefined,
          ),
        );
      }}
      onPointerUp={end}
      onPointerCancel={end}
    >
      <GripMark handle={handle} zoom={zoom} />
    </div>
  );
}
