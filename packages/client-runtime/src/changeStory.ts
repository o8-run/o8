import type { FileDiffMetadata, Hunk } from "@pierre/diffs";

import {
  explainChanges,
  findSignatureChanges,
  type ReadableFile,
  type Renamed,
  type SignatureChange,
} from "./changeReading.ts";
import { changeRows, rowText, type ChangedFile, type ChangeRow } from "./changeRows.ts";
import { codeLanguage } from "./codeLines.ts";

export type { SignatureChange } from "./changeReading.ts";
export type { ChangedFile } from "./changeRows.ts";

/** Shorter runs save no reading, and are often coincidence: closing brackets, a sorted import. */
const LEAST_LINES = 5;
const LEAST_CHARACTERS = 40;
/** A line found in more places than this says little about where a block came from. */
const MOST_PLACES = 64;
const MOST_CHANGED_LINES = 50_000;
/** Reading code costs more than comparing lines, so a huge change is only searched for moves. */
const MOST_READ_LINES = 20_000;

/** What happened to some lines, when that is all that happened to them. */
export type WhatHappened =
  | {
      readonly kind: "moved";
      readonly direction: "from" | "to";
      readonly path: string;
      /** Null when they moved to or from another file. */
      readonly line: number | null;
      readonly reindented: boolean;
      /** Lines that went missing between these on the way here. */
      readonly lost: number;
    }
  | { readonly kind: "renamed"; readonly names: ReadonlyArray<Renamed> }
  | { readonly kind: "spacing" }
  | { readonly kind: "comments" };

interface Run {
  readonly start: number;
  readonly end: number;
  readonly lines: number;
  readonly what: WhatHappened;
  /** A run of old lines whose new lines are shown as this one, so only that one says so. */
  readonly shownBy?: number;
}

export interface ReadFile<File extends ChangedFile = FileDiffMetadata> {
  readonly file: File;
  readonly hunks: File["hunks"];
  readonly rows: ReadonlyArray<ChangeRow>;
  readonly runs: ReadonlyArray<Run>;
  readonly signatures: ReadonlyArray<SignatureChange>;
  /** The new files most of this one went to. */
  readonly splitInto: ReadonlyArray<string>;
  /** Changes left once everything with a plain explanation is set aside. */
  readonly realChanges: number;
}

/** What a fold's id names: a fold joins blocks that end up next to each other. */
export const foldedBlocks = (id: string) => id.split("\n");

/** Lines left out of a diff, and what happened to them. */
export interface ChangeFold {
  readonly id: string;
  readonly lines: number;
  readonly what: WhatHappened;
}

/** Words about lines that stay. */
export type ChangeNote =
  | { readonly kind: "signature"; readonly change: SignatureChange }
  | { readonly kind: "split"; readonly paths: ReadonlyArray<string> };

/** Something said under a line; `row` is that line, or -1 at the top of the file. */
export interface ChangeMark {
  readonly row: number;
  readonly fold?: ChangeFold;
  readonly note?: ChangeNote;
}

/** The same, by the line number the web's viewer hangs it on; line 0 is the top of the file. */
export interface PlacedMark extends Omit<ChangeMark, "row"> {
  readonly side: "additions" | "deletions";
  readonly lineNumber: number;
}

export interface FoldedFile {
  readonly fileDiff: FileDiffMetadata;
  readonly marks: ReadonlyArray<PlacedMark>;
}

interface ChangedLine {
  readonly file: number;
  readonly row: number;
  readonly segment: number;
  readonly text: string;
  readonly indent: string;
}

function lineOf(file: ChangedFile, row: ChangeRow) {
  const line = rowText(file, row);
  const text = line.trim();
  return { text, indent: text === "" ? "" : line.slice(0, line.indexOf(text[0]!)) };
}

function changedLines(files: ReadonlyArray<ReadableFile>, kind: "addition" | "deletion") {
  const lines: ChangedLine[] = [];
  for (const [file, { file: diff, rows }] of files.entries()) {
    for (const [index, row] of rows.entries()) {
      if (row.kind !== kind) continue;
      lines.push({ file, row: index, segment: row.segment, ...lineOf(diff, row) });
    }
  }
  return lines;
}

const follows = (next: ChangedLine | undefined, line: ChangedLine) =>
  next !== undefined && next.file === line.file && next.row === line.row + 1;

/** What was put before the old indentation, or taken from it; null when it is neither. */
function indentChange(from: string, to: string) {
  if (to.endsWith(from)) return `+${to.slice(0, to.length - from.length)}`;
  if (from.endsWith(to)) return `-${from.slice(0, from.length - to.length)}`;
  return null;
}

function longestMatch(
  added: ReadonlyArray<ChangedLine>,
  removed: ReadonlyArray<ChangedLine>,
  taken: ReadonlySet<number>,
  at: number,
  places: ReadonlyArray<number>,
  /** Whether indentation carries no meaning in this file. */
  freeIndent: boolean,
) {
  let best: {
    from: number;
    length: number;
    change: string;
    reindented: boolean;
    inPlace: boolean;
  } | null = null;
  let bestLines = 0;
  for (const from of places) {
    const change = indentChange(removed[from]!.indent, added[at]!.indent);
    const reindented = change !== "+" && change !== "-";
    const inPlace =
      removed[from]!.file === added[at]!.file && removed[from]!.segment === added[at]!.segment;
    if (change === null || (reindented && inPlace && !freeIndent)) continue;
    let length = 0;
    let lines = 0;
    let characters = 0;
    for (let offset = 0; ; offset += 1) {
      const old = removed[from + offset];
      const next = added[at + offset];
      if (!old || !next || taken.has(from + offset) || old.text !== next.text) break;
      if (
        offset > 0 &&
        !(follows(old, removed[from + offset - 1]!) && follows(next, added[at + offset - 1]!))
      )
        break;
      if (old.text === "") continue;
      if (indentChange(old.indent, next.indent) !== change) break;
      length = offset + 1;
      lines += 1;
      characters += old.text.replace(/[^\p{L}\p{N}]/gu, "").length;
    }
    if (lines < LEAST_LINES || characters < LEAST_CHARACTERS || lines <= bestLines) continue;
    best = { from, length, change, reindented, inPlace: reindented && inPlace };
    bestLines = lines;
  }
  return best;
}

/** An old line and the new one it became, by their rows. */
type Pair = readonly [old: number, next: number];

/** Lines git kept in place, such as a closing bracket, that a moved block can go on past. */
const MOST_KEPT_LINES = 3;

/** Follows a moved block past lines that git counts as unchanged on one of its two sides. */
function moreOfBlock(
  origin: ChangeRowsOf,
  target: ChangeRowsOf,
  [old, next]: Pair,
  step: 1 | -1,
  change: string,
  isFree: (side: "addition" | "deletion", row: number) => boolean,
) {
  const pairs: Pair[] = [];
  let waiting: Pair[] = [];
  let kept = 0;
  const walk = ({ rows }: ChangeRowsOf, from: number, skip: "addition" | "deletion") => {
    let at = from + step;
    while (rows[at]?.kind === skip) at += step;
    return rows[at]?.hunk === rows[from]!.hunk ? at : -1;
  };
  for (;;) {
    old = walk(origin, old, "addition");
    next = walk(target, next, "deletion");
    if (old < 0 || next < 0) return pairs;
    const oldChanged = origin.rows[old]!.kind === "deletion";
    const newChanged = target.rows[next]!.kind === "addition";
    if (!oldChanged && !newChanged) return pairs;
    if ((oldChanged && !isFree("deletion", old)) || (newChanged && !isFree("addition", next)))
      return pairs;
    const before = lineOf(origin.file, origin.rows[old]!);
    const after = lineOf(target.file, target.rows[next]!);
    if (before.text !== after.text) return pairs;
    if (before.text !== "" && indentChange(before.indent, after.indent) !== change) return pairs;
    waiting.push([old, next]);
    if (!oldChanged || !newChanged) {
      kept += 1;
      if (kept > MOST_KEPT_LINES) return pairs;
    } else if (before.text !== "") {
      pairs.push(...waiting);
      waiting = [];
      kept = 0;
    }
  }
}

type ChangeRowsOf = Pick<ReadFile<ChangedFile>, "file" | "rows">;

type Draft<File extends ChangedFile> = {
  -readonly [Key in keyof ReadFile<File>]: ReadFile<File>[Key];
} & { runs: Run[] };

function findMoves(files: ReadonlyArray<Draft<ChangedFile>>) {
  const removed = changedLines(files, "deletion");
  const added = changedLines(files, "addition");
  const free = files.map(
    ({ file }) => !/^(?:python|other)$/.test(codeLanguage(file.name) ?? "other"),
  );
  const placesOf = new Map<string, number[]>();
  for (const [index, { text }] of removed.entries()) {
    if (text === "") continue;
    const places = placesOf.get(text);
    if (places) places.push(index);
    else placesOf.set(text, [index]);
  }
  const indexOf = (lines: ReadonlyArray<ChangedLine>) => {
    const indexes = files.map(({ rows }) => new Int32Array(rows.length));
    for (const [index, { file, row }] of lines.entries()) indexes[file]![row] = index;
    return indexes;
  };
  const removedAt = indexOf(removed);
  const addedAt = indexOf(added);
  const taken = new Set<number>();
  const arrived = new Set<number>();
  for (let at = 0; at < added.length; at += 1) {
    const places = placesOf.get(added[at]!.text);
    if (!places || places.length > MOST_PLACES || arrived.has(at)) continue;
    const to = added[at]!;
    const match = longestMatch(added, removed, taken, at, places, free[to.file]!);
    if (!match) continue;
    const from = removed[match.from]!;
    const { length, change, reindented, inPlace } = match;
    const target = files[to.file]!;
    const origin = files[from.file]!;
    if (inPlace) {
      for (let offset = 0; offset < length; offset += 1) taken.add(match.from + offset);
      at += length - 1;
      const what = { kind: "spacing" } as const;
      target.runs.push({ start: to.row, end: to.row + length, lines: length, what });
      target.runs.push({
        start: from.row,
        end: from.row + length,
        lines: length,
        what,
        shownBy: to.row,
      });
      continue;
    }
    const isFree = (side: "addition" | "deletion", row: number) =>
      side === "addition"
        ? !arrived.has(addedAt[to.file]![row]!)
        : !taken.has(removedAt[from.file]![row]!);
    const block = Array.from({ length }, (_, offset): Pair => [from.row + offset, to.row + offset]);
    const pairs = [
      ...moreOfBlock(origin, target, block[0]!, -1, change, isFree).reverse(),
      ...block,
      ...moreOfBlock(origin, target, block.at(-1)!, 1, change, isFree),
    ];
    const gone = pairs.filter(([old]) => origin.rows[old]!.kind === "deletion");
    const came = pairs.filter(([, next]) => target.rows[next]!.kind === "addition");
    for (const [old] of gone) taken.add(removedAt[from.file]![old]!);
    for (const [, next] of came) arrived.add(addedAt[to.file]![next]!);
    const inFile = to.file === from.file;
    for (const [index, [[old, start], lines]] of blocks(came, 1).entries()) {
      target.runs.push({
        start,
        end: start + lines,
        lines,
        what: {
          kind: "moved",
          direction: "from",
          path: origin.file.name,
          line: inFile ? origin.rows[old]!.oldAt : null,
          reindented,
          lost: index === 0 ? lostBefore(files, origin, target, old, start) : 0,
        },
      });
    }
    for (const [[start, next], lines] of blocks(gone, 0)) {
      origin.runs.push({
        start,
        end: start + lines,
        lines,
        what: {
          kind: "moved",
          direction: "to",
          path: target.file.name,
          line: inFile ? target.rows[next]!.newAt : null,
          reindented,
          lost: 0,
        },
      });
    }
  }
}

/** Pairs whose rows follow each other on one side, as the first of them and how many there are. */
function blocks(pairs: ReadonlyArray<Pair>, side: 0 | 1) {
  const found: [Pair, number][] = [];
  for (const [index, pair] of pairs.entries()) {
    const last = found.at(-1);
    if (last && pairs[index - 1]![side] + 1 === pair[side]) last[1] += 1;
    else found.push([pair, 1]);
  }
  return found;
}

/** How many lines were taken out between this block and the one above it, which moved along. */
function lostBefore(
  files: ReadonlyArray<Draft<ChangedFile>>,
  origin: Draft<ChangedFile>,
  target: Draft<ChangedFile>,
  from: number,
  to: number,
) {
  const above = target.runs.at(-1);
  if (above?.what.kind !== "moved" || above.what.direction !== "from") return 0;
  if (files.find(({ file }) => file.name === (above.what as { path: string }).path) !== origin)
    return 0;
  for (let row = above.end; row < to; row += 1) {
    if (rowText(target.file, target.rows[row]!).trim() !== "") return 0;
  }
  const before = origin.runs.filter(({ end }) => end <= from).at(-1);
  if (!before || before.lines !== above.lines) return 0;
  let lost = 0;
  for (let row = before.end; row < from; row += 1) {
    if (origin.rows[row]!.kind !== "deletion") return 0;
    if (rowText(origin.file, origin.rows[row]!).trim() !== "") lost += 1;
  }
  return lost;
}

/** The new files that hold most of what this file lost, when there are several. */
function splitInto(
  files: ReadonlyArray<Draft<ChangedFile>>,
  { file, rows, runs }: Draft<ChangedFile>,
) {
  const fresh = new Set(files.filter((one) => one.file.type === "new").map((one) => one.file.name));
  const paths = new Set<string>();
  let lines = 0;
  for (const run of runs) {
    if (run.what.kind !== "moved" || run.what.direction !== "to" || !fresh.has(run.what.path))
      continue;
    paths.add(run.what.path);
    lines += run.lines;
  }
  if (paths.size < 2) return [];
  const lost = rows.filter(
    (row) => row.kind === "deletion" && rowText(file, row).trim() !== "",
  ).length;
  return lines * 2 >= lost ? [...paths] : [];
}

function countRealChanges({ file, rows, runs }: Draft<ChangedFile>) {
  const explained = new Uint8Array(rows.length);
  for (const { start, end } of runs) explained.fill(1, start, end);
  let count = 0;
  for (let at = 0; at < rows.length; at += 1) {
    if (rows[at]!.kind === "context" || explained[at]) continue;
    const start = at;
    let blank = true;
    for (; at < rows.length && rows[at]!.kind !== "context" && !explained[at]; at += 1) {
      if (rowText(file, rows[at]!).trim() !== "") blank = false;
      if (rows[at + 1]?.hunk !== rows[at]!.hunk) {
        at += 1;
        break;
      }
    }
    // An empty line next to a block that moved went with it.
    if (!blank || !(explained[start - 1] || explained[at])) count += 1;
    at -= 1;
  }
  return count;
}

/**
 * Reads a whole change and says, for each part it is sure about, what happened: moved, renamed,
 * or only respaced or commented. All of it by rule. What no rule explains stays as it is.
 * Idea: @kapish_dima's semantic diff, https://x.com/kapish_dima/status/2127097989667680629
 */
export function readChanges<File extends ChangedFile>(
  diffs: ReadonlyArray<File>,
): ReadonlyArray<ReadFile<File>> {
  const files: Draft<File>[] = diffs.map((file) => ({
    file,
    hunks: file.hunks,
    rows: changeRows(file),
    runs: [],
    signatures: [],
    splitInto: [],
    realChanges: 0,
  }));
  const changed = files.reduce(
    (total, { rows }) =>
      total + rows.reduce((sum, { kind }) => sum + (kind === "context" ? 0 : 1), 0),
    0,
  );
  if (changed <= MOST_CHANGED_LINES) findMoves(files);
  if (changed <= MOST_READ_LINES) {
    const taken = files.map(({ rows }) => new Uint8Array(rows.length));
    const take = () => {
      for (const [file, { runs }] of files.entries()) {
        for (const { start, end } of runs) taken[file]!.fill(1, start, end);
      }
    };
    const isTaken = (file: number, row: number) => taken[file]![row] === 1;
    take();
    for (const [index, found] of explainChanges(files, isTaken).entries()) {
      const draft = files[index]!;
      for (const { start, end, what, names } of found) {
        const kinds = draft.rows.slice(start, end).filter(({ kind }) => kind === "addition").length;
        draft.runs.push({
          start,
          end,
          lines: Math.max(kinds, end - start - kinds),
          what: what === "renamed" ? { kind: what, names: names ?? [] } : { kind: what },
        });
      }
    }
    // A name that changed everywhere is no news about what a function takes.
    take();
    const signatures = findSignatureChanges(files, isTaken, (from, to) =>
      files[to]!.runs.some(
        ({ what }) =>
          what.kind === "moved" &&
          what.direction === "from" &&
          what.path === files[from]!.file.name,
      ),
    );
    for (const [index, draft] of files.entries()) draft.signatures = signatures[index]!;
  }
  for (const draft of files) {
    draft.runs.sort((a, b) => a.start - b.start);
    draft.splitInto = splitInto(files, draft);
    draft.realChanges = countRealChanges(draft);
  }
  return files;
}

/** Whether there is anything to say about a file that its lines do not say themselves. */
export const hasStory = ({ runs, signatures }: ReadFile<ChangedFile>) =>
  runs.length > 0 || signatures.length > 0;

/** A file in a few words: how many real changes it has, or the one thing that happened to it. */
export type FileHeadline =
  | { readonly kind: "real"; readonly count: number }
  | { readonly kind: "only"; readonly what: WhatHappened["kind"] | null };

export function fileHeadline(read: ReadFile<ChangedFile>): FileHeadline | null {
  const { file, rows, runs, realChanges } = read;
  // The header already says a file is new or gone.
  if (!hasStory(read) && (file.type === "new" || file.type === "deleted")) return null;
  if (realChanges > 0) return { kind: "real", count: realChanges };
  if (rows.length === 0) return null;
  const kinds = new Set(runs.map(({ what }) => what.kind));
  return { kind: "only", what: kinds.size === 1 ? [...kinds][0]! : null };
}

export interface DiffLine {
  readonly side: "additions" | "deletions";
  readonly line: number;
}

export interface FoldPlan {
  /** Rows left out. Those worth 2 are unchanged lines that nothing is left to read around. */
  readonly out: Uint8Array;
  readonly marks: ReadonlyArray<ChangeMark>;
}

const sameStory = (a: WhatHappened, b: WhatHappened) => {
  if (a.kind !== b.kind) return false;
  if (a.kind === "moved" && b.kind === "moved") {
    return a.direction === b.direction && a.path === b.path && a.reindented === b.reindented;
  }
  if (a.kind === "renamed" && b.kind === "renamed") {
    const names = (one: typeof a) => one.names.map(({ from, to }) => `${from}>${to}`).join();
    return names(a) === names(b);
  }
  return true;
};

/**
 * Which rows of a file to leave out, and what to say where they were, or null when there is
 * nothing to say. The blocks named in `shown` stay, and so does a block with one of the `kept`
 * lines, which a comment hangs on.
 */
export function planFolds(
  { file, rows, runs, signatures, splitInto: parts }: ReadFile<ChangedFile>,
  shown: ReadonlySet<string>,
  kept: ReadonlyArray<DiffLine> = [],
): FoldPlan | null {
  const isKept = ({ kind, oldAt, newAt }: ChangeRow) =>
    kept.some(({ side, line }) =>
      side === "additions"
        ? kind !== "deletion" && line === newAt
        : kind !== "addition" && line === oldAt,
    );
  const idOf = ({ start, end, what }: Run) => {
    const { kind, oldAt, newAt } = rows[start]!;
    return `${file.name}:${what.kind}:${kind}:${kind === "addition" ? newAt : oldAt}:${end - start}`;
  };
  const stays = (run: Run) =>
    shown.has(idOf(run)) || (kept.length > 0 && rows.slice(run.start, run.end).some(isKept));
  const byStart = new Map(runs.map((run) => [run.start, run]));
  const partners = new Map(
    runs.flatMap((run) => (run.shownBy === undefined ? [] : [[run.shownBy, run] as const])),
  );
  const hidden = runs.filter((run) => {
    const other = run.shownBy === undefined ? partners.get(run.start) : byStart.get(run.shownBy);
    return !stays(run) && !(other && stays(other));
  });
  if (hidden.length === 0 && signatures.length === 0 && parts.length === 0) return null;

  const runAt = new Map<number, Run>();
  for (const run of hidden) for (let at = run.start; at < run.end; at += 1) runAt.set(at, run);
  // Blank lines around a block went with it.
  for (const run of hidden) {
    if (run.what.kind !== "moved") continue;
    const { kind } = rows[run.start]!;
    for (const [from, step] of [
      [run.start - 1, -1],
      [run.end, 1],
    ] as const) {
      for (let at = from; rows[at]?.kind === kind && !runAt.has(at); at += step) {
        if (rowText(file, rows[at]!).trim() !== "" || isKept(rows[at]!)) break;
        runAt.set(at, run);
      }
    }
  }
  const busy = new Set<number>();
  for (const [at, row] of rows.entries()) {
    if (row.kind === "context" ? kept.length > 0 && isKept(row) : !runAt.has(at))
      busy.add(row.hunk);
  }
  for (const { row } of signatures) busy.add(rows[row]!.hunk);
  // The rest of the file opens from a line below the last block, so that one stays too.
  const lastRow = Math.max(-1, ...runAt.keys()) + 1;
  const endsWith = Math.max(...busy) > (rows[lastRow]?.hunk ?? Infinity) ? null : lastRow;

  const notes = new Map<number, ChangeNote[]>();
  for (const change of signatures) {
    notes.set(change.row, [...(notes.get(change.row) ?? []), { kind: "signature", change }]);
  }
  const out = new Uint8Array(rows.length);
  const marks: ChangeMark[] = [];
  if (parts.length > 0) marks.push({ row: -1, note: { kind: "split", paths: parts } });
  let above = -1;
  let lastRun: Run | undefined;
  for (const [at, row] of rows.entries()) {
    for (const note of notes.get(at) ?? []) marks.push({ row: above, note });
    const run = runAt.get(at);
    if (run) {
      out[at] = 1;
      if (lastRun === run || run.shownBy !== undefined) continue;
      lastRun = run;
      const partner = partners.get(run.start);
      const id = partner ? `${idOf(run)}\n${idOf(partner)}` : idOf(run);
      const previous = marks.at(-1);
      if (previous?.fold && previous.row === above && sameStory(previous.fold.what, run.what)) {
        const { fold } = previous;
        const what =
          fold.what.kind === "moved" && run.what.kind === "moved"
            ? { ...fold.what, lost: fold.what.lost + run.what.lost }
            : fold.what;
        marks[marks.length - 1] = {
          row: above,
          fold: { id: `${fold.id}\n${id}`, lines: fold.lines + run.lines, what },
        };
      } else {
        marks.push({ row: above, fold: { id, lines: run.lines, what: run.what } });
      }
      continue;
    }
    // With nothing left to read around it, a block needs only the line it sits under.
    if (!busy.has(row.hunk) && !runAt.has(at + 1) && at !== endsWith) {
      out[at] = 2;
      continue;
    }
    above = at;
  }
  return { out, marks };
}

function hunkOf(rows: ReadonlyArray<ChangeRow>, whole: Hunk, collapsedBefore: number): Hunk {
  const first = rows[0]!;
  const hunkContent: Hunk["hunkContent"] = [];
  let additionLines = 0;
  let deletionLines = 0;
  let context = 0;
  for (const row of rows) {
    const last = hunkContent.at(-1);
    if (row.kind === "context") {
      context += 1;
      if (last?.type === "context") last.lines += 1;
      else {
        hunkContent.push({
          type: "context",
          lines: 1,
          additionLineIndex: row.newIndex,
          deletionLineIndex: row.oldIndex,
        });
      }
      continue;
    }
    let change = last;
    if (change?.type !== "change") {
      change = {
        type: "change",
        additions: 0,
        deletions: 0,
        additionLineIndex: row.newIndex,
        deletionLineIndex: row.oldIndex,
      };
      hunkContent.push(change);
    }
    if (row.kind === "addition") {
      change.additions += 1;
      additionLines += 1;
    } else {
      change.deletions += 1;
      deletionLines += 1;
    }
  }
  const additionCount = context + additionLines;
  const deletionCount = context + deletionLines;
  return {
    ...whole,
    collapsedBefore,
    // Git names the line before an empty side.
    additionStart: first.newAt - (additionCount === 0 ? 1 : 0),
    additionCount,
    additionLines,
    additionLineIndex: first.newIndex,
    deletionStart: first.oldAt - (deletionCount === 0 ? 1 : 0),
    deletionCount,
    deletionLines,
    deletionLineIndex: first.oldIndex,
    hunkContent,
    splitLineStart: 0,
    unifiedLineStart: 0,
    splitLineCount: hunkContent.reduce(
      (total, part) =>
        total + (part.type === "context" ? part.lines : Math.max(part.additions, part.deletions)),
      0,
    ),
    unifiedLineCount: context + additionLines + deletionLines,
  };
}

function resize(lines: string[], length: number) {
  while (lines.length < length) lines.push("");
  lines.length = length;
}

/** The file without the parts that have an explanation, or null when there is nothing to say. */
export function foldFile(
  read: ReadFile,
  shown: ReadonlySet<string>,
  kept: ReadonlyArray<DiffLine> = [],
): FoldedFile | null {
  const { file, hunks, rows } = read;
  // Loading the unchanged lines rewrites a diff where it stands, and then its line indices differ.
  if (file.hunks !== hunks) return null;
  const plan = planFolds(read, shown, kept);
  if (!plan) return null;
  const { out } = plan;
  const marks = plan.marks.map(({ row, ...said }): PlacedMark => {
    const above = rows[row];
    return {
      ...said,
      side: above?.kind === "deletion" ? "deletions" : "additions",
      lineNumber: !above ? 0 : above.kind === "deletion" ? above.oldAt : above.newAt,
    };
  });
  if (!out.includes(1)) return { fileDiff: file, marks };

  const pieces: Hunk[] = [];
  // Highlighting walks the hunks and expects their lines back to back, so hidden ones come out.
  const goneNew = new Set<number>();
  const goneOld = new Set<number>();
  const leaveOut = ({ kind, newIndex, oldIndex }: ChangeRow) => {
    if (kind !== "deletion") goneNew.add(newIndex);
    if (kind !== "addition") goneOld.add(oldIndex);
  };
  let endsFolded = false;
  let piece: ChangeRow[] = [];
  let gap = 0;
  const flush = () => {
    if (piece.length === 0) return;
    pieces.push(hunkOf(piece, file.hunks[piece[0]!.hunk]!, gap));
    piece = [];
    gap = 0;
  };
  for (const [at, row] of rows.entries()) {
    if (row.hunk !== rows[at - 1]?.hunk) {
      flush();
      gap += file.hunks[row.hunk]!.collapsedBefore;
    }
    if (out[at] === 1) {
      flush();
      leaveOut(row);
      endsFolded = true;
      continue;
    }
    if (out[at] === 2) {
      flush();
      gap += 1;
      if (file.isPartial) leaveOut(row);
      continue;
    }
    piece.push({
      ...row,
      newIndex: row.newIndex - goneNew.size,
      oldIndex: row.oldIndex - goneOld.size,
    });
    endsFolded = false;
  }
  flush();

  let splitLineCount = 0;
  let unifiedLineCount = 0;
  for (const hunk of pieces) {
    hunk.splitLineStart = splitLineCount + hunk.collapsedBefore;
    hunk.unifiedLineStart = unifiedLineCount + hunk.collapsedBefore;
    splitLineCount += hunk.collapsedBefore + hunk.splitLineCount;
    unifiedLineCount += hunk.collapsedBefore + hunk.unifiedLineCount;
  }
  const additionLines = file.additionLines.filter((_, at) => !goneNew.has(at));
  const deletionLines = file.deletionLines.filter((_, at) => !goneOld.has(at));
  const last = pieces.at(-1);
  if (!file.isPartial && last) {
    // What follows the last hunk is counted from its line number, as if nothing came out. That
    // count has to match on both sides, which a block left out down there would break.
    const newEnd = last.additionStart + Math.max(last.additionCount - 1, 0);
    const oldEnd = last.deletionStart + Math.max(last.deletionCount - 1, 0);
    const below = endsFolded ? 0 : file.additionLines.length - newEnd;
    resize(additionLines, newEnd + below);
    resize(deletionLines, oldEnd + below);
    splitLineCount += below;
    unifiedLineCount += below;
  }
  return {
    fileDiff: {
      ...file,
      hunks: pieces,
      additionLines,
      deletionLines,
      splitLineCount,
      unifiedLineCount,
      ...(file.cacheKey
        ? { cacheKey: `${file.cacheKey}:folded:${marks.map(({ fold }) => fold?.id).join()}` }
        : {}),
    },
    marks,
  };
}
