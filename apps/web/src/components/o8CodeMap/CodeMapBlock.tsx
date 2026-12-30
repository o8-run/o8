import { type MapBox, fillBox } from "@oper8/client-runtime/state/o8-code-map-layout";
import type { O8CodeMapPart, O8CodeMapWorker } from "@oper8/contracts/o8CodeMap";
import { useGT } from "gt-react";
import { type CSSProperties, Fragment, type KeyboardEvent, type PointerEvent } from "react";

import { cn } from "../../lib/utils";
import { textDirection } from "../../textDirection";
import { FACE, UPRIGHT, levelRoom } from "./tilt";

/** The sizes a name can have, largest first. The width of a letter is about half its height. */
const SIZES = [
  { text: 15, line: 19, edge: 10, from: 24_000 },
  { text: 12.5, line: 16, edge: 7, from: 5_200 },
  { text: 11, line: 14, edge: 5, from: 0 },
  { text: 9.5, line: 11.5, edge: 3, from: 0 },
] as const;
const LETTER = 0.54;
const ABOUT = 15;
/** From here on a block shows what is inside it. */
const ROOMY = { w: 280, h: 210 };
const TILE_GAP = 5;
/** Over the parts it shows, where its own name stands. */
const HEAD = 46;

const at = ({ x, y, w, h }: MapBox): CSSProperties => ({ left: x, top: y, width: w, height: h });

/** Its largest parts, drawn as it would show them from inside. */
function tilesOf(part: O8CodeMapPart, { w, h }: MapBox) {
  if (w < ROOMY.w || h < ROOMY.h || part.inside.length < 2) return [];
  const inside = part.inside.slice(0, w * h > 160_000 ? 8 : 5);
  const boxes = fillBox(
    inside.map(({ lines }) => Math.max(lines, 60) ** 0.52),
    { x: 10, y: HEAD, w: w - 20, h: h - HEAD - 12 },
  );
  return inside.flatMap((tile, index) => {
    const box = boxes[index];
    return box
      ? [
          {
            ...tile,
            box: {
              x: box.x + TILE_GAP,
              y: box.y + TILE_GAP,
              w: box.w - 2 * TILE_GAP,
              h: box.h - 2 * TILE_GAP,
            },
          },
        ]
      : [];
  });
}

/** A long file name goes on to the next line where a word of it starts, not in the middle of one. */
const wordsOf = (name: string) => name.split(/(?<=[a-z0-9])(?=[A-Z.])|(?<=[-_ ])/);

/** The rows a name takes when none may be longer than this many letters. Null when a word is. */
function rowsAt(name: string, letters: number): number | null {
  let rows = 1;
  let used = 0;
  for (const { length } of wordsOf(name)) {
    if (length > letters) return null;
    if (used > 0 && used + length > letters) {
      rows += 1;
      used = 0;
    }
    used += length;
  }
  return rows;
}

/** The largest size a name is whole at, on one or two rows, and the smallest when there is none. */
function fitName(name: string, box: Pick<MapBox, "w" | "h">) {
  for (const { text, line, edge, from } of SIZES) {
    if (box.w * box.h < from) continue;
    for (const rows of [1, 2]) {
      const room = levelRoom(box, rows * line) - 2 * edge;
      const needed = rowsAt(name, room / (text * LETTER));
      if (needed !== null && needed <= rows) return { text, line, rows, room };
    }
  }
  const { text, line } = SIZES[3];
  const room = levelRoom(box, line) - 6;
  return room < 22 ? null : { text, line, rows: 1, room };
}

export function CodeMapBlock(props: {
  readonly part: O8CodeMapPart;
  readonly box: MapBox;
  /** How much of the theme's accent is in it, in percent. Null for code beside the real thing. */
  readonly tint: number | null;
  /** How far it stands over its slab, in pixels. */
  readonly tall: number;
  readonly working: ReadonlyArray<O8CodeMapWorker>;
  readonly picked: boolean;
  /** Something else is picked that has nothing to do with this one. */
  readonly aside: boolean;
  readonly inTabOrder: boolean;
  readonly label: string;
  readonly onPick: () => void;
  readonly onOpen: () => void;
  readonly onHover: (path: string | null) => void;
  readonly onPress: (event: PointerEvent<HTMLElement>) => void;
  readonly onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
}) {
  const { part, box, working } = props;
  const gt = useGT();
  const tiles = tilesOf(part, box);
  const face = tiles.length > 0 ? { w: box.w, h: HEAD } : box;
  const name = fitName(part.parts === undefined ? part.name : `${part.name} ${part.parts}`, face);
  const busy = working.length > 0;
  const taken = name === null ? 0 : name.rows * name.line;
  const pill = busy && name !== null && levelRoom(face, taken + 24) > 76;
  const aboutRoom = (rows: number) =>
    levelRoom(face, taken + (pill ? 24 : 0) + rows * ABOUT + 4) - 20;
  const aboutRows = [2, 1].find((rows) => aboutRoom(rows) > 90);
  const about =
    name !== null &&
    name.text >= 12.5 &&
    part.about &&
    aboutRows &&
    tiles.length === 0 &&
    props.tint !== null
      ? { rows: aboutRows, room: aboutRoom(aboutRows) }
      : null;
  const [first] = working;
  const tall = props.tall + (busy ? 4 : 0);
  return (
    <button
      type="button"
      data-map-part={part.path}
      data-plain={props.tint === null ? "" : undefined}
      data-picked={props.picked ? "" : undefined}
      data-busy={busy ? "" : undefined}
      data-aside={props.aside ? "" : undefined}
      aria-label={props.label}
      aria-pressed={props.picked}
      tabIndex={props.inTabOrder ? 0 : -1}
      className={cn("absolute z-2 cursor-default touch-none rounded-md outline-none select-none")}
      style={
        {
          ...at(box),
          "--o8-rest": `${tall}px`,
          "--o8-tint": `${props.tint ?? 0}%`,
        } as CSSProperties
      }
      onClick={props.onPick}
      onDoubleClick={props.onOpen}
      onPointerDown={props.onPress}
      onPointerEnter={() => props.onHover(part.path)}
      onPointerLeave={() => props.onHover(null)}
      onKeyDown={props.onKeyDown}
    >
      <span data-map-face="" className="absolute inset-0 block rounded-md" style={FACE}>
        {tiles.map((tile) => (
          <Tile
            key={tile.path}
            name={tile.name}
            box={tile.box}
            here={working.some(({ parts }) => parts.includes(tile.path))}
          />
        ))}
        {name === null ? null : (
          <span
            className="absolute inset-x-0 top-0 grid place-items-center"
            style={{ height: face.h }}
          >
            <span
              className="flex flex-col items-center text-center"
              style={{ transform: UPRIGHT, maxWidth: Math.max(name.room, about?.room ?? 0) }}
            >
              <span
                className={cn(
                  "max-w-full font-medium text-foreground",
                  name.rows > 1 ? "line-clamp-2 text-balance" : "truncate",
                )}
                style={{ fontSize: name.text, lineHeight: `${name.line}px`, maxWidth: name.room }}
                dir={textDirection(part.name)}
              >
                {name.rows > 1 ? <Words name={part.name} /> : part.name}
                {part.parts === undefined ? null : (
                  <span className="font-normal text-muted-foreground"> {part.parts}</span>
                )}
              </span>
              {about ? (
                <span
                  className="mt-0.5 line-clamp-(--o8-lines) text-xs leading-3.75 text-balance text-muted-foreground"
                  style={
                    {
                      "--o8-lines": about.rows,
                      maxWidth: Math.min(about.room, 300),
                    } as CSSProperties
                  }
                  dir={textDirection(part.about ?? "")}
                >
                  {part.about}
                </span>
              ) : null}
              {pill && first ? (
                <span
                  className="mt-1 block h-4.5 max-w-full truncate rounded-full bg-primary px-2 text-2xs leading-4.5 font-medium text-primary-foreground"
                  dir={textDirection(first.title)}
                >
                  {working.length === 1
                    ? first.title.trim() || gt`Working here`
                    : gt`${{ count: working.length }} chats`}
                </span>
              ) : null}
            </span>
          </span>
        )}
        {busy && !pill ? (
          <span className="absolute top-1.5 right-1.5 block size-2 rounded-full bg-primary" />
        ) : null}
      </span>
    </button>
  );
}

function Words({ name }: { readonly name: string }) {
  return wordsOf(name).map((word, index) => (
    // oxlint-disable-next-line react/no-array-index-key -- the words of one name, always in this order
    <Fragment key={index}>
      {index === 0 ? null : <wbr />}
      {word}
    </Fragment>
  ));
}

function Tile(props: { readonly name: string; readonly box: MapBox; readonly here: boolean }) {
  const name = fitName(props.name, props.box);
  return (
    <span
      data-map-tile={props.here ? "here" : ""}
      className="absolute grid place-items-center rounded-sm"
      style={at(props.box)}
    >
      {name === null ? null : (
        <span
          className={cn(
            "text-center text-muted-foreground",
            name.rows > 1 ? "line-clamp-2 text-balance" : "truncate",
          )}
          style={{
            transform: UPRIGHT,
            fontSize: Math.min(name.text, 12.5),
            lineHeight: `${name.line}px`,
            maxWidth: name.room,
          }}
          dir={textDirection(props.name)}
        >
          {name.rows > 1 ? <Words name={props.name} /> : props.name}
        </span>
      )}
    </span>
  );
}
