/** Idea: @backnotprop's code map, https://x.com/backnotprop/status/2122520688196227558 */
import {
  AREA_LABEL,
  type MapBox,
  type MapDirection,
  type MapPlaces,
  type MapShift,
  applyPlaces,
  arrangeMap,
  drawLines,
  liesIn,
  moveArea,
  movePart,
  partAround,
  partToward,
  shownAreas,
} from "@oper8/client-runtime/state/o8-code-map-layout";
import type {
  O8CodeMapArea,
  O8CodeMapChange,
  O8CodeMapPart,
  O8CodeMapView,
} from "@oper8/contracts/o8CodeMap";
import type { ThreadId } from "@oper8/contracts/baseSchemas";
import { T, useGT } from "gt-react";
import {
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";

import { cn } from "../../lib/utils";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import { textDirection } from "../../textDirection";
import { CodeMapBar, CodeMapZoom } from "./CodeMapBar";
import { CodeMapBlock } from "./CodeMapBlock";
import { CodeMapStrip } from "./CodeMapStrip";
import { DRAG_FRAME, followPointer } from "./dragOnMap";
import { FACE, UPRIGHT, seenBox, tableShape, toScreen, toTable } from "./tilt";
import { cameraTransform, useElementSize, useMapCamera } from "./useMapCamera";
import "./codeMap.css";

/** Laid out for the nearest of these, so a card a little wider does not move every block. */
const SHAPES = [0.5, 0.65, 0.85, 1.1, 1.45, 1.9, 2.5, 3.4];
/** The accent in an area's blocks and how far they stand up: most in the code all else is for. */
const LOOKS_BY_RANK = [
  { tint: 24, tall: 8 },
  { tint: 14, tall: 6 },
  { tint: 8, tall: 5 },
] as const;
const PLAIN = { tint: null, tall: 3 } as const;
const SLAB = 5;
const RESTING_LINES = 10;
const KEY_STEP = 40;
const KEY_TRIES = 14;
const ARROWS: Readonly<Record<string, MapDirection>> = {
  ArrowLeft: "left",
  ArrowRight: "right",
  ArrowUp: "up",
  ArrowDown: "down",
};
const WAYS: Readonly<Record<MapDirection, MapShift>> = {
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
};

interface MapActions {
  readonly project: string;
  readonly canChange: boolean;
  /** Whether a pinch past the map's limit goes on to the canvas around it. */
  readonly passZoom: boolean;
  readonly onGo: (path: string) => void;
  /** Resolves with whether it was kept. */
  readonly onChange: (change: O8CodeMapChange) => Promise<boolean>;
  /** Shows a file, or a folder's files. */
  readonly onFiles: (path: string) => void;
  readonly onChat: (threadId: ThreadId) => void;
  readonly onNewChat: (part: O8CodeMapPart) => void;
  /** The chats that changed a part, as rows of a menu. */
  readonly renderChats: (path: string) => ReactNode;
}

/** A project's code as blocks on a plane, one folder at a time. */
export function CodeMap(props: MapActions & { readonly view: O8CodeMapView }) {
  const { view, onGo, ...actions } = props;
  const { ref, size } = useElementSize();
  // Where the person came from, so going back up lands on the part they were in.
  const [from, setFrom] = useState<string | null>(null);
  // The levels on the way here. A block can lie two folders down, so the way back is not the folder above.
  const [way, setWay] = useState<ReadonlyArray<string>>([]);
  const go = (path: string) => {
    setFrom(view.path);
    setWay([...way, view.path].filter((step) => step !== path && liesIn(path, step)));
    onGo(path);
  };
  const above = view.path === "" ? null : (way.at(-1) ?? view.trail.at(-2)?.path ?? "");
  const empty = view.areas.length === 0;
  return (
    <div ref={ref} className="flex min-h-0 min-w-0 flex-1 flex-col">
      {size === null ? null : empty ? (
        <>
          <CodeMapBar
            view={view}
            above={above}
            project={props.project}
            canChange={false}
            nameOf={() => undefined}
            onGo={go}
            onChat={props.onChat}
            onArrange={() => {}}
            onUntuck={() => {}}
          />
          <p role="status" className="p-3 text-xs text-muted-foreground">
            {view.reading ? <T>Reading the code…</T> : <T>There is no code here yet.</T>}
          </p>
        </>
      ) : (
        <MapLevel
          key={view.path}
          {...actions}
          view={view}
          from={from}
          above={above}
          size={{ width: size.width, height: Math.max(1, size.height - BAR) }}
          onGo={go}
        />
      )}
    </div>
  );
}
const BAR = 32;

const scaled = ({ x, y, w, h }: MapBox, by: number): MapBox => ({
  x: x * by,
  y: y * by,
  w: w * by,
  h: h * by,
});
const boxStyle = ({ x, y, w, h }: MapBox): CSSProperties => ({
  left: x,
  top: y,
  width: w,
  height: h,
});
/** An area's box without the strip its name stands in. */
const slabOf = (box: MapBox, zoom: number): MapBox => ({ ...box, h: box.h - AREA_LABEL * zoom });
const samePlaces = (one: MapPlaces, other: MapPlaces) => {
  const paths = Object.keys(one);
  return (
    paths.length <= Object.keys(other).length &&
    paths.every((path) => {
      const [a, b] = [one[path], other[path]];
      return a?.x === b?.x && a?.y === b?.y && a?.area === b?.area;
    })
  );
};

function MapLevel(
  props: MapActions & {
    readonly view: O8CodeMapView;
    readonly from: string | null;
    /** The level "Back up" leads to. */
    readonly above: string | null;
    readonly size: { readonly width: number; readonly height: number };
  },
) {
  const { view, size, canChange, above } = props;
  const gt = useGT();
  const maskId = useId();
  const number = new Intl.NumberFormat(useFormattingLocale()).format;
  const areas = shownAreas(view.areas, view.arrangement);
  const [picked, setPicked] = useState(() =>
    props.from === null ? null : partAround(areas, props.from),
  );
  const [focused, setFocused] = useState(picked);
  const [hovered, setHovered] = useState<string | null>(null);
  const [renaming, setRenaming] = useState(false);
  /** Where blocks were just put, until the server has them there too. */
  const [draft, setDraft] = useState<MapPlaces | null>(null);
  if (draft && samePlaces(draft, view.arrangement.places)) setDraft(null);

  const wide = Math.log(tableShape(size.width / size.height));
  const shape = SHAPES.reduce((best, one) =>
    Math.abs(Math.log(one) - wide) < Math.abs(Math.log(best) - wide) ? one : best,
  );
  const automatic = arrangeMap(areas, view.links, shape);
  const layout = applyPlaces(automatic, draft ?? view.arrangement.places);
  const { viewRef, worldRef, camera, isMoved, panBy, zoomBy, fit, hold, show } = useMapCamera({
    box: seenBox(layout.box),
    size,
    passZoom: props.passZoom,
  });
  const { zoom } = camera;
  const placed = [...layout.areas.flatMap(({ parts }) => parts), ...layout.loose];
  const boxes = new Map(placed.map(({ part, box }) => [part.path, box]));
  const parts = new Map(placed.map(({ part }) => [part.path, part]));
  const nameOf = (path: string) => parts.get(path)?.name;
  const pickedPart = picked === null ? undefined : parts.get(picked);
  const lines = drawLines(boxes, view.links);
  const most = view.links[0]?.files ?? 1;
  const active = hovered ?? pickedPart?.path ?? null;
  const touching = lines.filter(({ from, to }) => from === active || to === active);
  const near = new Set(
    view.links.flatMap(({ from, to }) =>
      from === pickedPart?.path ? [to] : to === pickedPart?.path ? [from] : [],
    ),
  );
  const tabStop = focused !== null && parts.has(focused) ? focused : placed[0]?.part.path;

  const blockElement = (path: string) =>
    worldRef.current?.querySelector<HTMLElement>(`[data-map-part="${CSS.escape(path)}"]`);
  const goTo = (path: string) => {
    setFocused(path);
    setPicked(path);
    setRenaming(false);
    blockElement(path)?.focus({ preventScroll: true });
    const box = boxes.get(path);
    if (box) show(seenBox(box));
  };
  const arrivedRef = useRef(props.from !== null);
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- the keyboard goes on from the block the person arrives at, which only exists now
  useEffect(() => {
    if (!arrivedRef.current) return;
    arrivedRef.current = false;
    viewRef.current
      ?.querySelector<HTMLElement>('[data-map-part][tabindex="0"]')
      ?.focus({ preventScroll: true });
  }, [viewRef]);

  const put = async (places: MapPlaces) => {
    const { box } = applyPlaces(automatic, places);
    if (JSON.stringify(box) !== JSON.stringify(layout.box)) hold();
    setDraft(places);
    if (!(await props.onChange({ _tag: "place", path: view.path, places })))
      setDraft((now) => (now === places ? null : now));
  };
  const open = ({ kind, path }: O8CodeMapPart) =>
    kind === "file" ? props.onFiles(path) : props.onGo(path);
  const nudge = (path: string, direction: MapDirection) => {
    const own = boxes.get(path);
    if (!own) return;
    const way = WAYS[direction];
    // Blocks cannot lie on each other, so past a neighbour the next free place is a longer step.
    for (let step = 1; step <= KEY_TRIES; step++) {
      const places = movePart(layout, path, {
        x: way.x * step * KEY_STEP,
        y: way.y * step * KEY_STEP,
      });
      const next = places[path];
      if (!next || (next.x - own.x) * way.x + (next.y - own.y) * way.y < 1) continue;
      void put(places);
      show(seenBox(next));
      return;
    }
  };
  const onBlockKey = (event: KeyboardEvent<HTMLElement>, part: O8CodeMapPart) => {
    const direction = ARROWS[event.key];
    if (direction && event.shiftKey) {
      if (canChange) nudge(part.path, direction);
    } else if (direction && !event.altKey && !event.metaKey && !event.ctrlKey) {
      const next = partToward(boxes, part.path, direction);
      if (next !== null) goTo(next);
    } else if (event.key === "Enter") open(part);
    else if (event.key === "F2" && canChange) {
      setPicked(part.path);
      setRenaming(true);
    } else return;
    event.preventDefault();
    event.stopPropagation();
  };
  const onMapKey = (event: KeyboardEvent<HTMLElement>) => {
    if (event.metaKey || event.ctrlKey || event.target instanceof HTMLInputElement) return;
    if (event.key === "Escape" && pickedPart) setPicked(null);
    else if ((event.key === "Escape" || event.key === "Backspace") && above !== null)
      props.onGo(above);
    else if (event.key === "+" || event.key === "=") zoomBy(1.25);
    else if (event.key === "-") zoomBy(0.8);
    else if (event.key === "0") fit();
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  const dragged = (
    event: PointerEvent<HTMLElement>,
    moved: HTMLElement | null,
    path: string | null,
    drop: (by: MapShift) => MapPlaces,
  ) => {
    event.stopPropagation();
    if (!canChange || moved === null) return;
    const world = worldRef.current;
    const rest = () => {
      moved.style.transform = "";
      moved.style.zIndex = "";
      moved.removeAttribute("data-held");
      world?.removeAttribute("data-dragging");
    };
    followPointer(event, {
      onMove: (x, y) => {
        const by = toTable({ x, y });
        moved.style.transform = `translate(${by.x}px, ${by.y}px)`;
        moved.style.zIndex = "5";
        moved.setAttribute("data-held", "");
        world?.setAttribute("data-dragging", "");
      },
      onEnd: (x, y, dropped) => {
        rest();
        if (!dropped) return;
        const places = drop(toTable({ x: x / zoom, y: y / zoom }));
        void put(places);
        // Dropped on another block it goes to the nearest free place, which can be out of view.
        const landed = path === null ? undefined : places[path];
        if (landed) show(seenBox(landed));
      },
    });
  };
  const onGround = (event: PointerEvent<HTMLElement>) => {
    if (event.target instanceof Element && event.target.closest("button")) return;
    let [lastX, lastY] = [0, 0];
    followPointer(event, {
      onMove: (x, y) => {
        panBy(x - lastX, y - lastY);
        [lastX, lastY] = [x, y];
      },
      onEnd: () => {},
    });
  };

  const labelOf = (part: O8CodeMapPart) => {
    const working = view.workers.filter((worker) => worker.parts.includes(part.path));
    const about = gt`${{ name: part.name }}, ${{ lines: number(part.lines) }} lines`;
    return working.length === 0
      ? about
      : `${about}, ${gt`Working here`}: ${working.map(({ title }) => title).join(", ")}`;
  };
  const block = (
    part: O8CodeMapPart,
    box: MapBox,
    look: { readonly tint: number | null; readonly tall: number },
  ) => (
    <CodeMapBlock
      key={part.path}
      part={part}
      box={scaled(box, zoom)}
      tint={look.tint}
      tall={look.tall * Math.min(1.6, Math.max(0.6, zoom))}
      working={view.workers.filter((worker) => worker.parts.includes(part.path))}
      picked={part.path === picked}
      aside={pickedPart !== undefined && part.path !== picked && !near.has(part.path)}
      inTabOrder={part.path === tabStop}
      label={labelOf(part)}
      onPick={() => {
        setFocused(part.path);
        setPicked(part.path);
        if (part.path !== picked) setRenaming(false);
      }}
      onOpen={() => open(part)}
      onHover={setHovered}
      onPress={(event) =>
        dragged(event, event.currentTarget, part.path, (by) => movePart(layout, part.path, by))
      }
      onKeyDown={(event) => onBlockKey(event, part)}
    />
  );
  const areaName = ({ kind, name }: O8CodeMapArea) =>
    kind === "main"
      ? gt`Main code`
      : kind === "files"
        ? gt`Files`
        : kind === "rest"
          ? gt`Also here`
          : name || props.project;
  const all = scaled(layout.box, zoom);
  const far = { x: all.x - 200, y: all.y - 200, width: all.w + 400, height: all.h + 400 };
  /** All of the table but the area names, as on a printed map where a road stops short of a name. */
  const besideNames = [
    `M${far.x},${far.y}h${far.width}v${far.height}h${-far.width}z`,
    ...layout.areas.map(({ area, box }) => {
      const slab = slabOf(scaled(box, zoom), zoom);
      const more = area.more === undefined ? 0 : 8 + `${area.more}`.length;
      const wide = Math.min(slab.w, (areaName(area).length + more) * 6.4 + 12);
      const corners = [
        { x: 0, y: 4 },
        { x: wide, y: 4 },
        { x: wide, y: 24 },
        { x: 0, y: 24 },
      ].map(toTable);
      return `M${corners.map(({ x, y }) => `${slab.x + 6 + x},${slab.y + slab.h + y}`).join("L")}z`;
    }),
  ].join("");
  const pickedBox = pickedPart && boxes.get(pickedPart.path);
  const pickedAt =
    pickedBox &&
    toScreen({ x: pickedBox.x + pickedBox.w / 2, y: pickedBox.y + pickedBox.h / 2 }).y * zoom +
      camera.y;

  return (
    <>
      <CodeMapBar
        view={view}
        above={above}
        project={props.project}
        canChange={canChange}
        nameOf={nameOf}
        onGo={props.onGo}
        onChat={props.onChat}
        onArrange={() => {
          setDraft(null);
          fit();
          void props.onChange({ _tag: "arrange", path: view.path });
        }}
        onUntuck={(path, name) => void props.onChange({ _tag: "tuck", path, name, away: false })}
      />
      <div
        ref={viewRef}
        {...{ [DRAG_FRAME]: "" }}
        data-o8-code-map=""
        role="group"
        aria-label={gt`Code map`}
        className="relative min-h-0 flex-1 cursor-grab touch-none overflow-hidden outline-none select-none active:cursor-grabbing"
        onPointerDown={onGround}
        onClick={(event) => {
          if (!(event.target instanceof Element) || event.target.closest("button, section")) return;
          setPicked(null);
          setRenaming(false);
        }}
        onKeyDown={onMapKey}
      >
        <div
          ref={worldRef}
          className="group/map absolute top-0 left-0 size-0 origin-top-left transition-opacity duration-150 starting:opacity-0 motion-reduce:transition-none"
          style={{ transform: cameraTransform(camera) }}
        >
          {/* On the table and over the slabs, so a line goes under every block on its way. */}
          <svg
            aria-hidden
            className="pointer-events-none absolute z-1 size-px overflow-visible text-primary transition-opacity duration-150 group-data-dragging/map:opacity-20 motion-reduce:transition-none"
          >
            <mask id={maskId} maskUnits="userSpaceOnUse" className="mask-type-alpha" {...far}>
              <path fillRule="evenodd" d={besideNames} />
            </mask>
            <g mask={`url(#${maskId})`}>
              <g transform={`scale(${zoom})`}>
                {lines
                  .filter((line) => line.clear && !touching.includes(line))
                  .slice(0, RESTING_LINES)
                  .map((line) => (
                    <Line
                      key={`${line.from}>${line.to}`}
                      path={line.path}
                      share={line.files / most}
                      look={active === null ? "rest" : "aside"}
                    />
                  ))}
                {touching.map((line) => (
                  <Line
                    key={`${line.from}>${line.to}`}
                    path={line.path}
                    share={line.files / most}
                    look="active"
                  />
                ))}
              </g>
            </g>
          </svg>
          {layout.areas.map((one, rank) => (
            <div key={one.area.path} data-map-area={one.area.path}>
              <div
                data-map-ground=""
                className="absolute translate-x-1 translate-y-2.5 rounded-lg"
                style={boxStyle(slabOf(scaled(one.box, zoom), zoom))}
              />
              <div
                data-map-slab=""
                className="absolute rounded-lg"
                style={
                  {
                    ...boxStyle(slabOf(scaled(one.box, zoom), zoom)),
                    ...FACE,
                    "--o8-tall": `${SLAB}px`,
                  } as CSSProperties
                }
              />
              <AreaLabel
                area={one.area}
                name={areaName(one.area)}
                box={slabOf(scaled(one.box, zoom), zoom)}
                canMove={canChange}
                onFiles={props.onFiles}
                onPress={(event) =>
                  dragged(event, event.currentTarget.closest("[data-map-area]"), null, (by) =>
                    moveArea(layout, one.area.path, by),
                  )
                }
              />
              {one.parts.map(({ part, box }) =>
                block(
                  part,
                  box,
                  one.area.kind === "rest"
                    ? PLAIN
                    : (LOOKS_BY_RANK[Math.min(rank, LOOKS_BY_RANK.length - 1)] ?? PLAIN),
                ),
              )}
            </div>
          ))}
          {layout.loose.map(({ part, box }) => block(part, box, LOOKS_BY_RANK[1]))}
        </div>
        <CodeMapZoom zoom={zoom} onZoom={zoomBy} onFit={isMoved ? fit : null} />
        {pickedPart && pickedAt !== undefined ? (
          <CodeMapStrip
            key={pickedPart.path}
            part={pickedPart}
            uses={view.links.flatMap(({ from, to }) =>
              from === pickedPart.path ? (nameOf(to) ?? []) : [],
            )}
            usedBy={view.links.flatMap(({ from, to }) =>
              to === pickedPart.path ? (nameOf(from) ?? []) : [],
            )}
            working={view.workers.filter((worker) => worker.parts.includes(pickedPart.path))}
            atTop={pickedAt > size.height / 2}
            canChange={canChange}
            renaming={renaming}
            onRenaming={setRenaming}
            onRename={(name) => {
              setRenaming(false);
              blockElement(pickedPart.path)?.focus({ preventScroll: true });
              if (name !== pickedPart.name)
                void props.onChange({
                  _tag: "rename",
                  path: pickedPart.path,
                  name: name === "" ? null : name,
                });
            }}
            onTuck={() => {
              setPicked(null);
              void props.onChange({
                _tag: "tuck",
                path: pickedPart.path,
                name: pickedPart.name,
                away: true,
              });
            }}
            onOpen={() => open(pickedPart)}
            onFiles={() => props.onFiles(pickedPart.path)}
            onChat={props.onChat}
            onNewChat={() => props.onNewChat(pickedPart)}
            onClose={() => {
              setPicked(null);
              blockElement(pickedPart.path)?.focus({ preventScroll: true });
            }}
            chats={props.renderChats(pickedPart.path)}
          />
        ) : null}
      </div>
    </>
  );
}

/** How strong a line is, from the weakest to the strongest one. */
const LOOKS = {
  rest: [0.22, 0.33],
  aside: [0.07, 0.08],
  active: [0.6, 0.35],
} as const;

function Line(props: {
  readonly path: string;
  /** Against the strongest line of this folder. */
  readonly share: number;
  readonly look: keyof typeof LOOKS;
}) {
  const [least, more] = LOOKS[props.look];
  return (
    <path
      d={props.path}
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeOpacity={least + more * props.share}
      strokeWidth={1 + 1.4 * Math.sqrt(props.share)}
      vectorEffect="non-scaling-stroke"
    />
  );
}

/** Names an area, and is what the whole of it is dragged by. */
function AreaLabel(props: {
  readonly area: O8CodeMapArea;
  readonly name: string;
  readonly box: MapBox;
  readonly canMove: boolean;
  readonly onFiles: (path: string) => void;
  readonly onPress: (event: PointerEvent<HTMLElement>) => void;
}) {
  const { area, name, box } = props;
  const gt = useGT();
  if (box.w < 40) return null;
  return (
    <div
      className="pointer-events-none absolute z-3 flex w-max origin-top-left items-center pt-1.5 pl-1 text-xs leading-4 font-medium text-muted-foreground"
      style={{
        left: box.x + 6,
        top: box.y + box.h,
        maxWidth: box.w,
        transform: UPRIGHT,
      }}
    >
      <span
        className={cn(
          "pointer-events-auto min-w-0 touch-none truncate",
          props.canMove && "cursor-grab active:cursor-grabbing",
        )}
        dir={textDirection(name)}
        onPointerDown={props.onPress}
      >
        {name}
      </span>
      {area.more === undefined ? null : (
        <button
          type="button"
          className="pointer-events-auto shrink-0 cursor-pointer rounded-sm px-1 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          onClick={() => props.onFiles(area.path)}
        >
          {gt`· ${{ count: area.more }} more`}
        </button>
      )}
    </div>
  );
}
