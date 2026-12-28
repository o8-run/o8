import type { FileDiffMetadata, Hunk } from "@pierre/diffs";

/** Shorter runs save no reading, and are often coincidence: closing brackets, a sorted import. */
const LEAST_LINES = 5;
const LEAST_CHARACTERS = 40;
/** A line found in more places than this says little about where a block came from. */
const MOST_PLACES = 64;
const MOST_CHANGED_LINES = 50_000;

interface Row {
  readonly kind: "context" | "addition" | "deletion";
  readonly hunk: number;
  readonly segment: number;
  /** Line numbers, and for the side a row is not on, the number its next line has. */
  readonly oldAt: number;
  readonly newAt: number;
  readonly oldIndex: number;
  readonly newIndex: number;
}

interface MovedRun {
  readonly start: number;
  readonly end: number;
  readonly otherFile: number;
  readonly otherLine: number;
  readonly reindented: boolean;
}

export interface MovedFile {
  readonly file: FileDiffMetadata;
  readonly hunks: FileDiffMetadata["hunks"];
  readonly rows: ReadonlyArray<Row>;
  readonly runs: ReadonlyArray<MovedRun>;
}

/** What a fold's id names: a fold joins blocks that end up next to each other. */
export const foldedBlocks = (id: string) => id.split("\n");

/** Lines left out of a diff because they are the same somewhere else in it. */
export interface MovedCodeFold {
  readonly id: string;
  /** The line it sits under; line 0 is the top of the file. */
  readonly side: "additions" | "deletions";
  readonly lineNumber: number;
  readonly lines: number;
  readonly direction: "from" | "to";
  readonly path: string;
  /** Null when they moved to or from another file. */
  readonly line: number | null;
  readonly reindented: boolean;
}

export interface FoldedFile {
  readonly fileDiff: FileDiffMetadata;
  readonly folds: ReadonlyArray<MovedCodeFold>;
}

function fileRows(file: FileDiffMetadata): Row[] {
  const rows: Row[] = [];
  let segment = 0;
  for (const [index, hunk] of file.hunks.entries()) {
    let oldAt = hunk.deletionStart + (hunk.deletionCount === 0 ? 1 : 0);
    let newAt = hunk.additionStart + (hunk.additionCount === 0 ? 1 : 0);
    const push = (kind: Row["kind"], oldIndex: number, newIndex: number) => {
      rows.push({ kind, hunk: index, segment, oldAt, newAt, oldIndex, newIndex });
      if (kind !== "addition") oldAt += 1;
      if (kind !== "deletion") newAt += 1;
    };
    for (const content of hunk.hunkContent) {
      segment += 1;
      const { deletionLineIndex: oldIndex, additionLineIndex: newIndex } = content;
      if (content.type === "context") {
        for (let at = 0; at < content.lines; at += 1) push("context", oldIndex + at, newIndex + at);
        continue;
      }
      for (let at = 0; at < content.deletions; at += 1) push("deletion", oldIndex + at, newIndex);
      for (let at = 0; at < content.additions; at += 1) {
        push("addition", oldIndex + content.deletions, newIndex + at);
      }
    }
  }
  return rows;
}

interface ChangedLine {
  readonly file: number;
  readonly row: number;
  readonly segment: number;
  readonly text: string;
  readonly indent: string;
}

function changedLines(files: ReadonlyArray<MovedFile>, kind: "addition" | "deletion") {
  const lines: ChangedLine[] = [];
  for (const [file, { file: diff, rows }] of files.entries()) {
    for (const [index, row] of rows.entries()) {
      if (row.kind !== kind) continue;
      const line =
        (kind === "addition"
          ? diff.additionLines[row.newIndex]
          : diff.deletionLines[row.oldIndex]) ?? "";
      const text = line.trim();
      const indent = text === "" ? "" : line.slice(0, line.indexOf(text[0]!));
      lines.push({ file, row: index, segment: row.segment, text, indent });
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
) {
  let best: { from: number; length: number; reindented: boolean } | null = null;
  let bestLines = 0;
  for (const from of places) {
    const change = indentChange(removed[from]!.indent, added[at]!.indent);
    const reindented = change !== "+" && change !== "-";
    const inPlace =
      removed[from]!.file === added[at]!.file && removed[from]!.segment === added[at]!.segment;
    // Code indented where it stands did not move.
    if (change === null || (reindented && inPlace)) continue;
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
    best = { from, length, reindented };
    bestLines = lines;
  }
  return best;
}

/** Finds blocks of lines that one part of a change removes and another part adds unchanged. */
export function findMovedCode(diffs: ReadonlyArray<FileDiffMetadata>): ReadonlyArray<MovedFile> {
  const files = diffs.map((file) => ({
    file,
    hunks: file.hunks,
    rows: fileRows(file),
    runs: [] as MovedRun[],
  }));
  const removed = changedLines(files, "deletion");
  const added = changedLines(files, "addition");
  if (removed.length + added.length > MOST_CHANGED_LINES) return files;
  const placesOf = new Map<string, number[]>();
  for (const [index, { text }] of removed.entries()) {
    if (text === "") continue;
    const places = placesOf.get(text);
    if (places) places.push(index);
    else placesOf.set(text, [index]);
  }
  const taken = new Set<number>();
  for (let at = 0; at < added.length; at += 1) {
    const places = placesOf.get(added[at]!.text);
    if (!places || places.length > MOST_PLACES) continue;
    const match = longestMatch(added, removed, taken, at, places);
    if (!match) continue;
    const from = removed[match.from]!;
    const to = added[at]!;
    const { length, reindented } = match;
    files[to.file]!.runs.push({
      start: to.row,
      end: to.row + length,
      otherFile: from.file,
      otherLine: files[from.file]!.rows[from.row]!.oldAt,
      reindented,
    });
    files[from.file]!.runs.push({
      start: from.row,
      end: from.row + length,
      otherFile: to.file,
      otherLine: files[to.file]!.rows[to.row]!.newAt,
      reindented,
    });
    for (let offset = 0; offset < length; offset += 1) taken.add(match.from + offset);
    at += length - 1;
  }
  for (const { runs } of files) runs.sort((a, b) => a.start - b.start);
  return files;
}

function hunkOf(rows: ReadonlyArray<Row>, whole: Hunk, collapsedBefore: number): Hunk {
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

const foldId = (path: string, { kind, oldAt, newAt }: Row, lines: number) =>
  `${path}:${kind}:${kind === "addition" ? newAt : oldAt}:${lines}`;

export interface DiffLine {
  readonly side: "additions" | "deletions";
  readonly line: number;
}

/**
 * The file without its moved blocks, or null when it has none to leave out. The blocks named in
 * `shown` stay, and so does a block with one of the `kept` lines, which a comment hangs on.
 */
export function foldMovedFile(
  files: ReadonlyArray<MovedFile>,
  index: number,
  shown: ReadonlySet<string>,
  kept: ReadonlyArray<DiffLine> = [],
): FoldedFile | null {
  const { file, hunks, rows, runs } = files[index]!;
  // Loading the unchanged lines rewrites a diff where it stands, and then its line indices differ.
  if (file.hunks !== hunks) return null;
  const isKept = ({ kind, oldAt, newAt }: Row) =>
    kept.some(({ side, line }) =>
      side === "additions"
        ? kind === "addition" && line === newAt
        : kind === "deletion" && line === oldAt,
    );
  const hidden = runs.filter(
    ({ start, end }) =>
      !shown.has(foldId(file.name, rows[start]!, end - start)) &&
      !rows.slice(start, end).some(isKept),
  );
  if (hidden.length === 0) return null;

  const runAt = new Map<number, MovedRun>();
  for (const run of hidden) for (let at = run.start; at < run.end; at += 1) runAt.set(at, run);
  const isBlank = (row: Row) =>
    (row.kind === "addition"
      ? file.additionLines[row.newIndex]
      : file.deletionLines[row.oldIndex]
    )?.trim() === "";
  // Blank lines around a block went with it.
  for (const run of hidden) {
    const { kind } = rows[run.start]!;
    for (const [from, step] of [
      [run.start - 1, -1],
      [run.end, 1],
    ] as const) {
      for (let at = from; rows[at]?.kind === kind && !runAt.has(at); at += step) {
        if (!isBlank(rows[at]!) || isKept(rows[at]!)) break;
        runAt.set(at, run);
      }
    }
  }
  const busy = new Set<number>();
  for (const [at, row] of rows.entries())
    if (row.kind !== "context" && !runAt.has(at)) busy.add(row.hunk);
  // The rest of the file opens from a line below the last block, so that one stays too.
  const lastRow = Math.max(...runAt.keys()) + 1;
  const endsWith = Math.max(...busy) > (rows[lastRow]?.hunk ?? Infinity) ? null : lastRow;

  const folds: MovedCodeFold[] = [];
  const pieces: Hunk[] = [];
  // Highlighting walks the hunks and expects their lines back to back, so hidden ones come out.
  const goneNew = new Set<number>();
  const goneOld = new Set<number>();
  const leaveOut = ({ kind, newIndex, oldIndex }: Row) => {
    if (kind !== "deletion") goneNew.add(newIndex);
    if (kind !== "addition") goneOld.add(oldIndex);
  };
  let endsFolded = false;
  let piece: Row[] = [];
  let gap = 0;
  let above: Row | null = null;
  let lastRun: MovedRun | undefined;
  let lastAbove: Row | null = null;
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
    const run = runAt.get(at);
    if (run) {
      flush();
      leaveOut(row);
      endsFolded = true;
      if (lastRun === run) continue;
      const first = rows[run.start]!;
      const lines = run.end - run.start;
      const direction = first.kind === "addition" ? "from" : "to";
      const path = files[run.otherFile]!.file.name;
      const previous = folds.at(-1);
      if (
        previous &&
        lastAbove === above &&
        previous.direction === direction &&
        previous.path === path &&
        previous.reindented === run.reindented
      ) {
        folds[folds.length - 1] = {
          ...previous,
          id: `${previous.id}\n${foldId(file.name, first, lines)}`,
          lines: previous.lines + lines,
        };
      } else {
        folds.push({
          id: foldId(file.name, first, lines),
          side: above?.kind === "deletion" ? "deletions" : "additions",
          lineNumber: above === null ? 0 : above.kind === "deletion" ? above.oldAt : above.newAt,
          lines,
          direction,
          path,
          line: run.otherFile === index ? run.otherLine : null,
          reindented: run.reindented,
        });
      }
      lastRun = run;
      lastAbove = above;
      continue;
    }
    // With nothing left to read around it, a block needs only the line it sits under.
    if (!busy.has(row.hunk) && !runAt.has(at + 1) && at !== endsWith) {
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
    above = row;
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
        ? { cacheKey: `${file.cacheKey}:moved:${folds.map(({ id }) => id).join()}` }
        : {}),
    },
    folds,
  };
}
