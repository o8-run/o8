import { useGT } from "gt-react";
import { type CSSProperties, type PointerEvent, useLayoutEffect, useRef, useState } from "react";

import { observeResize } from "../../lib/observeResize";
import { cn } from "../../lib/utils";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { useLabelContextMenu } from "./canvasContextMenus";
import { edgeStyle, pastEdge } from "./canvasEdge";
import {
  finishWriting,
  labelBox,
  labelsOf,
  labelsWith,
  toggleLine,
  useLabels,
} from "./canvasLabels";
import { type Point, linkPath, toScreen, touches } from "./freeCanvas";
import { cardsOn, pointOnCanvas, shownBoxes } from "./freeCanvasActions";
import { type Label, keepFreeCanvas, useFreeCanvas } from "./freeCanvasStore";
import { dropPicked, heldWith, moveGroup, pickOnly, togglePicked, usePicked } from "./pickedCards";
import type { Rect } from "./splitLayout";
import { useSplitLayoutStore } from "./splitLayoutStore";

const DRAG_DISTANCE = 4;
/** In canvas pixels, and the least it is on screen: a label names what is too small to read. */
const TEXT = 20;
const LEAST_TEXT = 13;
/** So close to its card, in canvas pixels, a label needs no line. */
const NEAR = 24;
/** Over every card, and behind the desktop's web pages. */
const LABELS_Z = 28;

function useShownLabels() {
  const canvas = useFreeCanvas();
  const root = useSplitLayoutStore((state) => state.root);
  const cards = new Map(cardsOn(canvas, root));
  return { cards, view: canvas.view, labels: labelsWith(labelsOf(canvas), (id) => cards.has(id)) };
}

const isNear = (label: Rect, card: Rect) =>
  touches(label, {
    x: card.x - NEAR,
    y: card.y - NEAR,
    w: card.w + 2 * NEAR,
    h: card.h + 2 * NEAR,
  });

/** Lines under the cards, from each label to the cards it is about. */
export function LabelLines() {
  const { cards, view, labels } = useShownLabels();
  const sizes = useLabels((state) => state.sizes);
  return (
    <svg
      aria-hidden
      data-o8-agent-lines=""
      className="pointer-events-none absolute inset-0 size-full overflow-visible"
    >
      <g style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})` }}>
        {Object.entries(labels).flatMap(([id, label]) => {
          const from = labelBox(id, label, sizes);
          return label.to.flatMap((card) => {
            const box = cards.get(card);
            if (!box || isNear(from, box)) return [];
            const { path, end } = linkPath(from, box);
            return [
              <g key={`${id}:${card}`} data-o8-agent-line="">
                <path d={path} fill="none" vectorEffect="non-scaling-stroke" />
                <circle cx={end.x} cy={end.y} r={5} />
              </g>,
            ];
          });
        })}
      </g>
    </svg>
  );
}

/** Text on the canvas itself, over the cards. */
export function O8CanvasLabels() {
  const { labels, view } = useShownLabels();
  const [pull, setPull] = useState<{ readonly from: Rect; readonly to: Point } | null>(null);
  const line = pull && linkPath(pull.from, { ...pull.to, w: 0, h: 0 });
  return (
    <div
      data-o8-labels=""
      className="pointer-events-none absolute inset-y-0 left-0 overflow-clip"
      style={{ right: "var(--o8-dock, 0px)", zIndex: LABELS_Z }}
    >
      {line ? (
        <svg aria-hidden className="absolute inset-0 size-full overflow-visible">
          <g
            data-o8-agent-line="working"
            style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})` }}
          >
            <path d={line.path} fill="none" vectorEffect="non-scaling-stroke" />
            <circle cx={line.end.x} cy={line.end.y} r={5} />
          </g>
        </svg>
      ) : null}
      {Object.entries(labels).map(([id, label]) => (
        <CanvasLabel key={id} id={id} label={label} onPull={setPull} />
      ))}
    </div>
  );
}

function CanvasLabel(props: {
  readonly id: string;
  readonly label: Label;
  readonly onPull: (pull: { readonly from: Rect; readonly to: Point } | null) => void;
}) {
  const { id, label } = props;
  const gt = useGT();
  const view = useFreeCanvas((state) => state.view);
  const writing = useLabels((state) => state.writing === id);
  const picked = usePicked((state) => state.ids.includes(id));
  const openMenu = useLabelContextMenu();
  const boxRef = useRef<HTMLDivElement>(null);
  const heldRef = useRef<{ at: Point; group: ReturnType<typeof heldWith>; moved: boolean } | null>(
    null,
  );

  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- lines start at the label's edge, and only the browser knows how large its text is
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const measure = () =>
      useLabels.setState(({ sizes }) => ({
        sizes: { ...sizes, [id]: { w: box.offsetWidth, h: box.offsetHeight } },
      }));
    measure();
    return observeResize(box, measure);
  }, [id]);

  const width = useLabels((state) => state.sizes[id]?.w ?? 0);
  const { x, y } = toScreen(view, { x: label.x, y: label.y, w: 0, h: 0 });
  const past = pastEdge(x, width, view.zoom);
  const end = () => {
    if (heldRef.current?.moved) keepFreeCanvas();
    heldRef.current = null;
  };
  return (
    <div
      ref={boxRef}
      data-o8-label={id}
      data-o8-past-edge={past ? "" : undefined}
      className={cn(
        "group/label pointer-events-auto absolute top-0 left-0 w-max max-w-[20em] touch-none bg-(--o8-pane-fill) font-medium leading-snug text-foreground [-webkit-app-region:no-drag]",
        writing ? "cursor-text" : "cursor-grab select-none active:cursor-grabbing",
      )}
      style={
        {
          transform: `translate(${x}px, ${y}px) scale(${view.zoom}) translateY(-100%)`,
          transformOrigin: "0 0",
          fontSize: Math.max(TEXT, LEAST_TEXT / view.zoom),
          "--o8-px": `${1 / view.zoom}px`,
          outline: picked ? "calc(2 * var(--o8-px)) solid var(--primary)" : undefined,
          ...edgeStyle(past),
        } as CSSProperties
      }
      onDoubleClick={() => useLabels.setState({ writing: id })}
      onContextMenu={(event) => openMenu(event, id)}
      onPointerDown={(event) => {
        if (writing || event.button !== 0) return;
        if (event.shiftKey) return togglePicked(id);
        if (!picked) pickOnly(id);
        event.currentTarget.setPointerCapture(event.pointerId);
        heldRef.current = {
          at: { x: event.clientX, y: event.clientY },
          group: heldWith(id),
          moved: false,
        };
      }}
      onPointerMove={(event) => {
        const held = heldRef.current;
        if (!held) return;
        const by = { x: event.clientX - held.at.x, y: event.clientY - held.at.y };
        if (!held.moved && Math.hypot(by.x, by.y) < DRAG_DISTANCE) return;
        held.moved = true;
        moveGroup(held.group, { x: by.x / view.zoom, y: by.y / view.zoom });
      }}
      onPointerUp={end}
      onPointerCancel={end}
    >
      {writing ? (
        <textarea
          autoFocus
          aria-label={gt`Text`}
          placeholder={gt`Write something`}
          defaultValue={label.text}
          rows={1}
          data-o8-label-text
          className="field-sizing-content block min-w-[8em] max-w-[20em] resize-none bg-transparent outline-none placeholder:text-muted-foreground"
          onFocus={(event) => event.currentTarget.select()}
          onBlur={(event) => finishWriting(id, event.currentTarget.value)}
          onKeyDown={(event) => {
            event.stopPropagation();
            const done = event.key === "Escape" || (event.key === "Enter" && !event.shiftKey);
            if (!done || event.nativeEvent.isComposing) return;
            event.preventDefault();
            event.currentTarget.blur();
          }}
        />
      ) : (
        <div data-o8-label-text className="whitespace-pre-wrap wrap-anywhere">
          {label.text}
        </div>
      )}
      {writing ? null : <LineDot id={id} label={label} onPull={props.onPull} />}
    </div>
  );
}

/** Pulls a line from a label to a card. On a card that has one, it takes the line away. */
function LineDot(props: {
  readonly id: string;
  readonly label: Label;
  readonly onPull: (pull: { readonly from: Rect; readonly to: Point } | null) => void;
}) {
  const { id, label, onPull } = props;
  const gt = useGT();
  const heldRef = useRef(false);
  const pointAt = (event: PointerEvent<HTMLElement>) => {
    const canvas = document.querySelector("[data-o8-free]")?.getBoundingClientRect();
    return pointOnCanvas({
      x: event.clientX - (canvas?.x ?? 0),
      y: event.clientY - (canvas?.y ?? 0),
    });
  };
  const cardAt = (at: Point) =>
    shownBoxes().findLast(([, box]) => touches(box, { ...at, w: 1, h: 1 }))?.[0];
  const end = (event: PointerEvent<HTMLElement>) => {
    if (!heldRef.current) return;
    heldRef.current = false;
    onPull(null);
    dropPicked();
    const card = event.type === "pointerup" ? cardAt(pointAt(event)) : undefined;
    if (card !== undefined) toggleLine(id, card);
  };
  return (
    <SharedTooltipTrigger
      label={gt`Pull to a card to draw a line`}
      side="right"
      render={
        <div
          aria-hidden
          className="absolute top-1/2 left-full flex -translate-x-1/2 -translate-y-1/2 cursor-crosshair touch-none items-center justify-center opacity-0 group-hover/label:opacity-100 active:opacity-100"
          style={{ width: "calc(24 * var(--o8-px))", height: "calc(24 * var(--o8-px))" }}
          onDoubleClick={(event) => event.stopPropagation()}
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            event.stopPropagation();
            event.currentTarget.setPointerCapture(event.pointerId);
            heldRef.current = true;
          }}
          onPointerMove={(event) => {
            event.stopPropagation();
            if (!heldRef.current) return;
            const to = pointAt(event);
            onPull({ from: labelBox(id, label), to });
            const card = cardAt(to);
            if (card === undefined) dropPicked();
            else pickOnly(card);
          }}
          onPointerUp={end}
          onPointerCancel={end}
        >
          <span
            className="rounded-full border-primary bg-background"
            style={{
              width: "calc(11 * var(--o8-px))",
              height: "calc(11 * var(--o8-px))",
              borderWidth: "calc(2 * var(--o8-px))",
            }}
          />
        </div>
      }
    />
  );
}
