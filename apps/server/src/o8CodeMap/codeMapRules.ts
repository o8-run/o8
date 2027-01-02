/** What the person changed on a project's map, and which parts a chat's files lie in. */
import {
  O8CodeMapArrangement,
  type O8CodeMapChange,
  O8CodeMapPlace,
  type O8CodeMapWorker,
} from "@oper8/contracts/o8CodeMap";
import type { ThreadId } from "@oper8/contracts/baseSchemas";
import * as Schema from "effect/Schema";

import { type CodeView, partFinder } from "./codeView.ts";

export const ARRANGEMENTS_FILE = "o8-code-maps.json";

const SavedMap = Schema.Struct({
  names: O8CodeMapArrangement.fields.names,
  tucked: O8CodeMapArrangement.fields.tucked,
  /** By the folder shown, then by part. */
  places: Schema.Record(Schema.String, Schema.Record(Schema.String, O8CodeMapPlace)),
});
export type SavedMap = typeof SavedMap.Type;

export const SavedMaps = Schema.Struct({ projects: Schema.Record(Schema.String, SavedMap) });
export type SavedMaps = typeof SavedMaps.Type;

export const UNTOUCHED: SavedMap = { names: {}, tucked: [], places: {} };

const without = <A>(record: Readonly<Record<string, A>>, key: string): Record<string, A> =>
  Object.fromEntries(Object.entries(record).filter(([one]) => one !== key));

export function changeMap(map: SavedMap, change: O8CodeMapChange): SavedMap {
  switch (change._tag) {
    case "place": {
      const tucked = new Set(map.tucked.map(({ path }) => path));
      // A part that is tucked away is not among them, and comes back where it was.
      const kept = Object.entries(map.places[change.path] ?? {}).filter(([part]) =>
        tucked.has(part),
      );
      const places = { ...Object.fromEntries(kept), ...change.places };
      return { ...map, places: { ...map.places, [change.path]: places } };
    }
    case "arrange":
      return { ...map, places: without(map.places, change.path) };
    case "rename":
      return {
        ...map,
        names:
          change.name === null
            ? without(map.names, change.path)
            : { ...map.names, [change.path]: change.name },
      };
    case "tuck": {
      const others = map.tucked.filter(({ path }) => path !== change.path);
      return {
        ...map,
        tucked: change.away ? [...others, { path: change.path, name: change.name }] : others,
      };
    }
  }
}

export const arrangementOf = (map: SavedMap, path: string): O8CodeMapArrangement => ({
  places: map.places[path] ?? {},
  names: map.names,
  tucked: map.tucked,
});

export interface Working {
  readonly threadId: ThreadId;
  readonly title: string;
  readonly files: ReadonlyArray<string>;
}

/** Marks the parts shown, and the ones drawn inside them, that a working chat changed. */
export function workersOn(
  view: CodeView,
  working: ReadonlyArray<Working>,
): ReadonlyArray<O8CodeMapWorker> {
  if (working.length === 0) return [];
  const partOf = partFinder(view.areas);
  const inside = new Map(
    view.areas.flatMap(({ parts }) => parts.map((part) => [part.path, part.inside] as const)),
  );
  return working.map(({ threadId, title, files }) => {
    const parts = new Set<string>();
    for (const file of files) {
      const part = partOf(file);
      if (part === null) continue;
      parts.add(part);
      const within = inside
        .get(part)
        ?.find(({ path }) =>
          path.endsWith("-*")
            ? file.startsWith(path.slice(0, -1))
            : file === path || file.startsWith(`${path}/`),
        );
      if (within) parts.add(within.path);
    }
    return { threadId, title, parts: [...parts], files: files.length };
  });
}

/** A chat may work in its own checkout, and some agents name files from the disk's root. */
export function inProject(file: string, checkouts: ReadonlyArray<string | null>): string | null {
  const plain = file.replaceAll("\\", "/");
  for (const checkout of checkouts) {
    if (checkout === null) continue;
    const start = `${checkout.replaceAll("\\", "/").replace(/\/$/, "")}/`;
    if (plain.startsWith(start)) return plain.slice(start.length);
  }
  return /^(?:\/|[A-Za-z]:\/|\.\.\/)/.test(plain) ? null : plain.replace(/^\.\//, "");
}
