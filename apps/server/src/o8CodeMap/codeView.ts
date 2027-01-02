/** One look at the map: the parts of a folder, grouped by where they live, and who uses whom. */
import type {
  O8CodeMapArea,
  O8CodeMapLink,
  O8CodeMapPart,
  O8CodeMapStep,
} from "@oper8/contracts/o8CodeMap";

import { isCode } from "./codeFacts.ts";
import { type CodeIndex, nameOf, parentOf } from "./codeIndex.ts";
import { folderTitle, isManifest, readableName } from "./codeNames.ts";

interface Folder {
  readonly path: string;
  readonly folders: Map<string, Folder>;
  /** The files right in it, by their place in the index. */
  readonly own: Array<number>;
  lines: number;
  files: number;
  codeFiles: number;
  manifest: boolean;
}

const folderAt = (path: string): Folder => ({
  path,
  folders: new Map(),
  own: [],
  lines: 0,
  files: 0,
  codeFiles: 0,
  manifest: false,
});

export interface CodeTree {
  readonly index: CodeIndex;
  readonly root: Folder;
}

export const isHidden = (path: string) => /(?:^|\/)\./.test(path);

export function buildTree(index: CodeIndex): CodeTree {
  const root = folderAt("");
  index.files.forEach(({ path, lines }, at) => {
    if (isHidden(path)) return;
    const code = isCode(path);
    let folder = root;
    const names = path.split("/");
    for (let depth = 0; ; depth++) {
      folder.files++;
      if (code) {
        folder.lines += lines;
        folder.codeFiles++;
      }
      if (depth === names.length - 1) break;
      const name = names[depth] ?? "";
      let next = folder.folders.get(name);
      if (!next) {
        next = folderAt(names.slice(0, depth + 1).join("/"));
        folder.folders.set(name, next);
      }
      folder = next;
    }
    folder.own.push(at);
    if (isManifest(path)) folder.manifest = true;
  });
  return { index, root };
}

/** Folders that share the start of their name, such as `provider-*`, are one part until opened. */
const FAMILY = "-*";
const FAMILY_LEAST = 3;
const MOST_PARTS = 28;
const MOST_FILES = 16;
const MOST_REST = 9;
const MOST_AREAS = 4;
const MOST_LINKS = 160;
const MOST_INSIDE = 6;
/** Less of the code than this is not an area of its own, nor worth a loose file's block. */
const LEAST_AREA = 0.04;
const LEAST_LOOSE_FILE = 0.004;

function familiesOf(names: ReadonlyArray<string>): ReadonlyMap<string, ReadonlyArray<string>> {
  const starts = new Map<string, Array<string>>();
  for (const name of names) {
    const words = name.split("-");
    for (let count = 1; count < words.length; count++) {
      const start = words.slice(0, count).join("-");
      const members = starts.get(start);
      if (members) members.push(name);
      else starts.set(start, [name]);
    }
  }
  const families = new Map<string, ReadonlyArray<string>>();
  const taken = new Set<string>();
  // The largest first, and of two with the same members the one that says more.
  for (const [start, members] of [...starts].toSorted(
    ([a, x], [b, y]) => y.length - x.length || b.length - a.length,
  )) {
    const free = members.filter((name) => !taken.has(name));
    // A folder where everything shares a start gains nothing from being one part.
    if (free.length < FAMILY_LEAST || free.length === names.length) continue;
    families.set(start, free);
    for (const name of free) taken.add(name);
  }
  return families;
}

function findFolder(root: Folder, path: string): Folder | null {
  if (path === "") return root;
  let folder = root;
  for (const name of path.split("/")) {
    const next = folder.folders.get(name);
    if (!next) return null;
    folder = next;
  }
  return folder;
}

/** A folder that only leads to one other says nothing by itself. */
function settled(folder: Folder): Folder {
  let at = folder;
  for (;;) {
    const inside = [...at.folders.values()].filter(({ codeFiles }) => codeFiles > 0);
    const [only] = inside;
    const loose = at.codeFiles - (only?.codeFiles ?? 0);
    if (inside.length !== 1 || !only || loose > 0) return at;
    at = only;
  }
}

/** Everyone's name for the folder that holds the code says nothing to someone new. */
const isMainName = ({ path }: Folder) => /^(?:src|sources?|lib|app)$/i.test(nameOf(path));

const byLines = (a: { readonly lines: number }, b: { readonly lines: number }) => b.lines - a.lines;

/** `X.test.ts` goes with `X.ts`: together they are one thing. */
const testedFile = (path: string) =>
  nameOf(path)
    .replace(/(?:\.browser|\.integration|\.e2e)?[._](?:test|spec|story|stories)(?=\.\w+$)/, "")
    .replace(/^test_(?=\w+\.py$)/, "")
    .replace(/Tests?(?=\.swift$)/, "");

export interface CodeView {
  readonly path: string;
  readonly trail: ReadonlyArray<O8CodeMapStep>;
  readonly areas: ReadonlyArray<O8CodeMapArea>;
  readonly links: ReadonlyArray<O8CodeMapLink>;
  readonly lines: number;
  readonly files: number;
}

export function viewOf({ index, root }: CodeTree, asked: string): CodeView | null {
  const family = asked.endsWith(FAMILY) ? nameOf(asked).slice(0, -FAMILY.length) : null;
  const found = findFolder(root, family === null ? asked : parentOf(asked));
  if (!found) return null;
  const here = family === null ? settled(found) : found;

  const titleOf = (folder: Folder, prefix = "") => {
    const facts = index.folders.get(folder.path);
    const name = nameOf(folder.path);
    return folderTitle(
      prefix && name.startsWith(`${prefix}-`) ? name.slice(prefix.length + 1) : name,
      facts?.title,
    );
  };
  const aboutOf = (folder: Folder) => {
    const facts = index.folders.get(folder.path);
    if (facts?.about !== undefined) return facts.about;
    const { title } = facts ?? {};
    return title !== undefined && title !== titleOf(folder) ? title : undefined;
  };
  const insideOf = (folder: Folder): O8CodeMapPart["inside"] => {
    const at = main(settled(folder));
    const names = familiesOf([...at.folders.keys()]);
    const inFamily = new Set([...names.values()].flat());
    const parts = [
      ...[...names].map(([start, members]) => ({
        path: `${at.path === "" ? "" : `${at.path}/`}${start}${FAMILY}`,
        name: readableName(start),
        lines: members.reduce((sum, name) => sum + (at.folders.get(name)?.lines ?? 0), 0),
      })),
      ...[...at.folders.values()]
        .filter(({ path }) => !inFamily.has(nameOf(path)))
        .map((one) => ({ path: one.path, name: titleOf(one), lines: one.lines })),
    ].filter(({ lines }) => lines > 0);
    if (parts.length > 1) return parts.toSorted(byLines).slice(0, MOST_INSIDE);
    // Without folders to name, its largest files say what it holds.
    const [only] = [...at.folders.values()].filter(({ lines }) => lines > at.lines * 0.6);
    return (only ?? at).own
      .flatMap((one) => index.files[one] ?? [])
      .filter(
        ({ path }) =>
          isCode(path) && testedFile(path) === nameOf(path) && !/^__\w+__\.py$/.test(nameOf(path)),
      )
      .toSorted(byLines)
      .slice(0, MOST_INSIDE)
      .map(({ path, lines }) => ({ path, name: nameOf(path).replace(/\.\w+$/, ""), lines }));
  };
  /** Most packages keep nearly everything in one folder, such as `src`. */
  const main = (folder: Folder): Folder => {
    const [largest] = [...folder.folders.values()].toSorted(byLines);
    return largest && isMainName(largest) && largest.lines > folder.lines * 0.3 ? largest : folder;
  };

  const folderPart = (folder: Folder, prefix = ""): O8CodeMapPart => {
    const about = aboutOf(folder);
    return {
      path: folder.path,
      name: titleOf(folder, prefix),
      kind: "folder",
      lines: folder.lines,
      files: folder.files,
      inside: insideOf(folder),
      ...(about === undefined ? {} : { about }),
    };
  };
  const familyPart = (at: Folder, start: string, members: ReadonlyArray<string>): O8CodeMapPart => {
    const folders = members.flatMap((name) => at.folders.get(name) ?? []).toSorted(byLines);
    return {
      path: `${at.path === "" ? "" : `${at.path}/`}${start}${FAMILY}`,
      name: readableName(start),
      kind: "family",
      lines: folders.reduce((sum, { lines }) => sum + lines, 0),
      files: folders.reduce((sum, { files }) => sum + files, 0),
      parts: folders.length,
      inside: folders.slice(0, MOST_INSIDE).map((folder) => ({
        path: folder.path,
        name: titleOf(folder, start),
        lines: folder.lines,
      })),
    };
  };
  const folderParts = (at: Folder, folders: ReadonlyArray<Folder>): Array<O8CodeMapPart> => {
    const families = familiesOf(folders.map(({ path }) => nameOf(path)));
    const inFamily = new Set([...families.values()].flat());
    return [
      ...[...families].map(([start, members]) => familyPart(at, start, members)),
      ...folders.filter(({ path }) => !inFamily.has(nameOf(path))).map((one) => folderPart(one)),
    ];
  };
  const fileParts = (at: Folder): Array<O8CodeMapPart> => {
    const own = at.own.map((one) => index.files[one]).filter((file) => file !== undefined);
    const shown = at.codeFiles > 0 ? own.filter(({ path }) => isCode(path)) : own;
    const byName = new Map<string, Array<(typeof own)[number]>>();
    const names = new Set(shown.map(({ path }) => nameOf(path)));
    for (const file of shown) {
      const tested = testedFile(file.path);
      const stem = names.has(tested)
        ? tested
        : ([...names].find((name) => name === tested.replace(/\.ts$/, ".tsx")) ??
          nameOf(file.path));
      byName.set(stem, [...(byName.get(stem) ?? []), file]);
    }
    return [...byName].map(([name, files]) => {
      const first = files.find(({ path }) => nameOf(path) === name) ?? files[0];
      return {
        path: first?.path ?? name,
        name,
        kind: "file" as const,
        lines: files.reduce((sum, { lines }) => sum + lines, 0),
        files: files.length,
        inside: [],
        ...(files.length > 1
          ? { with: files.filter((file) => file !== first).map(({ path }) => path) }
          : {}),
        ...(first?.about === undefined ? {} : { about: first.about }),
      };
    });
  };
  const area = (
    path: string,
    kind: O8CodeMapArea["kind"],
    name: string,
    parts: ReadonlyArray<O8CodeMapPart>,
    most = MOST_PARTS,
    worth: (part: O8CodeMapPart) => boolean = () => true,
  ): ReadonlyArray<O8CodeMapArea> => {
    const sorted = parts.toSorted(byLines);
    const shown = sorted.filter(worth).slice(0, most);
    if (shown.length === 0) return [];
    return [
      {
        path,
        kind,
        name,
        parts: shown,
        ...(sorted.length > shown.length ? { more: sorted.length - shown.length } : {}),
      },
    ];
  };

  const areas: Array<O8CodeMapArea> = [];
  if (family !== null) {
    const members = familiesOf([...here.folders.keys()]).get(family) ?? [];
    if (members.length === 0) return null;
    areas.push(
      ...area(
        asked,
        "folder",
        readableName(family),
        members.flatMap((name) => {
          const one = here.folders.get(name);
          return one ? [folderPart(one, family)] : [];
        }),
      ),
    );
  } else {
    const inside = [...here.folders.values()];
    const shelves = inside
      .filter((folder) => {
        if (folder.manifest || folder.lines <= here.lines * LEAST_AREA) return false;
        const holds = [...folder.folders.values()].filter(({ lines }) => lines > 0).length;
        const loose = folder.own.some((one) => isCode(index.files[one]?.path ?? ""));
        const most = folder.lines > here.lines * 0.5;
        return most ? holds + folder.own.length > 2 : holds >= FAMILY_LEAST && !loose;
      })
      .toSorted(byLines)
      .slice(0, MOST_AREAS);
    for (const shelf of shelves) {
      const folders = [...shelf.folders.values()].filter(({ lines }) => lines > 0);
      const most = shelf.lines > here.lines * 0.5 && here.lines > 0;
      areas.push(
        ...area(
          shelf.path,
          most && isMainName(shelf) ? "main" : "folder",
          titleOf(shelf),
          folderParts(shelf, folders),
        ),
      );
      const files = fileParts(shelf);
      if (most) areas.push(...area(`${shelf.path}/`, "files", titleOf(shelf), files, MOST_FILES));
    }
    const others = inside.filter((folder) => !shelves.includes(folder));
    const files = fileParts(here);
    if (shelves.length > 0) {
      const rest = [...folderParts(here, others), ...files];
      areas.push(
        ...area(`${here.path}/`, "rest", titleOf(here), rest, MOST_REST, (part) =>
          part.kind === "file"
            ? part.lines > here.lines * LEAST_LOOSE_FILE
            : part.lines > 0 || part.about !== undefined,
        ),
      );
    } else {
      areas.push(...area(here.path, "folder", titleOf(here), folderParts(here, others)));
      areas.push(...area(`${here.path}/`, "files", titleOf(here), files, MOST_FILES));
    }
  }

  return {
    path: asked,
    trail: trailOf(asked, (path) => {
      const folder = findFolder(root, path);
      return folder ? titleOf(folder) : readableName(nameOf(path).replace(/-\*$/, ""));
    }),
    areas,
    links: linksOf(index, areas),
    lines: found.lines,
    files: found.files,
  };
}

function trailOf(path: string, name: (path: string) => string): ReadonlyArray<O8CodeMapStep> {
  const parts = path === "" ? [] : path.split("/");
  return parts.map((_, at) => {
    const step = parts.slice(0, at + 1).join("/");
    return { path: step, name: name(step) };
  });
}

/** Finds the shown part a path is in: itself, the folder around it, or that folder's family. */
export function partFinder(areas: ReadonlyArray<O8CodeMapArea>): (path: string) => string | null {
  const byPath = new Map<string, string>();
  const families: Array<readonly [start: string, part: string]> = [];
  for (const { parts } of areas)
    for (const part of parts) {
      if (part.kind === "family") families.push([part.path.slice(0, -1), part.path]);
      else byPath.set(part.path, part.path);
      for (const path of part.with ?? []) byPath.set(path, part.path);
    }
  const known = new Map<string, string | null>();
  const find = (path: string): string | null => {
    const seen = known.get(path);
    if (seen !== undefined) return seen;
    const own =
      byPath.get(path) ??
      families.find(
        ([start]) => path.startsWith(start) && !path.slice(start.length).includes("/"),
      )?.[1];
    const part = own ?? (path === "" ? null : find(parentOf(path)));
    known.set(path, part);
    return part;
  };
  return find;
}

/** How many files of one part use another, the strongest first. */
function linksOf(
  index: CodeIndex,
  areas: ReadonlyArray<O8CodeMapArea>,
): ReadonlyArray<O8CodeMapLink> {
  const find = partFinder(areas);
  const counts = new Map<string, Map<string, number>>();
  index.files.forEach(({ path }, at) => {
    const from = find(path);
    if (from === null) return;
    const to = new Set<string>();
    for (const use of index.uses[at] ?? []) {
      const part = find(use);
      if (part !== null && part !== from) to.add(part);
    }
    if (to.size === 0) return;
    const row = counts.get(from) ?? new Map<string, number>();
    counts.set(from, row);
    for (const part of to) row.set(part, (row.get(part) ?? 0) + 1);
  });
  return [...counts]
    .flatMap(([from, row]) => [...row].map(([to, files]) => ({ from, to, files })))
    .toSorted((a, b) => b.files - a.files)
    .slice(0, MOST_LINKS);
}
