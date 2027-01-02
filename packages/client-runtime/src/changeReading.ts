import { rowText, type ChangedFile, type ChangeRow } from "./changeRows.ts";
import {
  codeLanguage,
  differOnlyInComments,
  differOnlyInSpacing,
  readCodeLines,
  type CodeLanguage,
  type CodeLine,
  type CodeToken,
} from "./codeLines.ts";

export interface Renamed {
  readonly from: string;
  readonly to: string;
  /** How many times the change replaces it. */
  readonly places: number;
}

/** A whole change, both its old and its new lines, that a few words can stand in for. */
export interface ExplainedChange {
  readonly start: number;
  readonly end: number;
  readonly what: "renamed" | "spacing" | "comments";
  readonly names?: ReadonlyArray<Renamed>;
}

/** What a function takes and gives back, before and after. */
export interface SignatureChange {
  readonly name: string;
  readonly row: number;
  readonly added: ReadonlyArray<string>;
  readonly dropped: ReadonlyArray<string>;
  readonly renamed: ReadonlyArray<{ readonly from: string; readonly to: string }>;
  /** Still taken, with another type or default. */
  readonly altered: ReadonlyArray<string>;
  readonly reordered: boolean;
  readonly gives: { readonly from: string; readonly to: string } | null;
}

interface Segment {
  readonly start: number;
  readonly end: number;
  readonly deletions: ReadonlyArray<number>;
  readonly additions: ReadonlyArray<number>;
}

export interface ReadableFile {
  readonly file: ChangedFile;
  readonly rows: ReadonlyArray<ChangeRow>;
}

const indentOf = (line: string) => line.length - line.trimStart().length;

/** One file with its lines read as code when a rule asks for them. */
class FileReading {
  readonly language: CodeLanguage | null;
  readonly segments: ReadonlyArray<Segment>;
  private readonly lines = new Map<number, ReadonlyMap<number, CodeLine> | null>();
  private readonly hunkStarts: number[] = [];

  readonly file: ChangedFile;
  readonly rows: ReadonlyArray<ChangeRow>;

  /** One reading for as long as a file's hunks last, since the files around it come in later. */
  static readonly known = new WeakMap<ChangedFile["hunks"], FileReading>();

  static of(this: void, file: ReadableFile) {
    const { hunks } = file.file;
    const known = FileReading.known.get(hunks);
    if (known?.rows === file.rows) return known;
    const reading = new FileReading(file);
    FileReading.known.set(hunks, reading);
    return reading;
  }

  constructor({ file, rows }: ReadableFile) {
    this.file = file;
    this.rows = rows;
    this.language = codeLanguage(file.name);
    const segments: { start: number; end: number; deletions: number[]; additions: number[] }[] = [];
    for (const [index, row] of rows.entries()) {
      if (row.hunk !== rows[index - 1]?.hunk) this.hunkStarts[row.hunk] = index;
      if (row.kind === "context") continue;
      let last = segments.at(-1);
      if (!last || last.end !== index || rows[last.start]!.segment !== row.segment) {
        last = { start: index, end: index, deletions: [], additions: [] };
        segments.push(last);
      }
      last.end = index + 1;
      (row.kind === "deletion" ? last.deletions : last.additions).push(index);
    }
    this.segments = segments;
  }

  text(row: number) {
    return rowText(this.file, this.rows[row]!);
  }

  hunkRows(hunk: number) {
    const start = this.hunkStarts[hunk]!;
    return { start, end: this.hunkStarts[hunk + 1] ?? this.rows.length };
  }

  /** The rows of a hunk read as code, or null when one of them starts or ends out of sight. */
  read(hunk: number): ReadonlyMap<number, CodeLine> | null {
    const known = this.lines.get(hunk);
    if (known !== undefined) return known;
    const { start, end } = this.hunkRows(hunk);
    let result: Map<number, CodeLine> | null = new Map();
    for (const side of ["addition", "deletion"] as const) {
      const rows: number[] = [];
      for (let row = start; row < end; row += 1) {
        const { kind } = this.rows[row]!;
        if (kind === "context" || kind === side) rows.push(row);
      }
      const read = readCodeLines(
        rows.map((row) => this.text(row)),
        this.language ?? "other",
      );
      if (read.some(({ sure }) => !sure)) {
        result = null;
        break;
      }
      for (const [index, row] of rows.entries()) result.set(row, read[index]!);
    }
    this.lines.set(hunk, result);
    return result;
  }
}

// Renames

const DECLARES: Partial<Record<CodeLanguage, RegExp>> = {
  js: /^(export\s+)?(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?(?:const\s+enum|const|let|var|function\*?|class|type|interface|enum)\s+([\w$]+)/,
  python: /^()(?:async\s+)?(?:def|class)\s+(\w+)/,
  rust: /^(pub(?:\([^)]*\))?\s+)?(?:async\s+|unsafe\s+|const\s+(?=fn))*(?:fn|struct|enum|trait|type|const|static(?:\s+mut)?|let(?:\s+mut)?)\s+(\w+)/,
  swift:
    /^()(?:(?:public|private|internal|fileprivate|open|final)\s+)*(?:func|class|struct|enum|protocol|typealias|actor|let|var)\s+(\w+)/,
};
DECLARES.jsx = DECLARES.js!;
const SWIFT_LOCAL_SCOPE = /\bfunc\b|\binit\b|\bif\b|\bguard\b|\bfor\b|\bwhile\b|\bswitch\b|\bdo\b/;

function declaredName(line: string, language: CodeLanguage) {
  const match = DECLARES[language]?.exec(line.trimStart());
  return match ? { name: match[2]!, exported: match[1] !== undefined, at: indentOf(line) } : null;
}

const KEYWORDS = new Set(
  (
    "return await new typeof in of instanceof as is if else yield async export default const let " +
    "var function class extends implements type interface enum keyof void delete throw case " +
    "satisfies not and or for while import from pub fn struct trait impl mut ref where dyn use " +
    "static func guard try some any inout protocol actor def lambda del with raise assert unsafe " +
    "move public private internal open fileprivate final override lazy weak abstract readonly " +
    "declare typealias elif do defer catch"
  ).split(" "),
);

/** Whether this word is the name itself, not a field, a key, a label, a tag or plain text. */
function isName(
  tokens: ReadonlyArray<CodeToken>,
  index: number,
  language: CodeLanguage,
  place: "declared" | "imported" | "used",
): boolean {
  const { value, at } = tokens[index]!;
  const before = tokens[index - 1];
  const after = tokens[index + 1];
  const afterThat = tokens[index + 2];
  for (const near of [before, after]) {
    if (near?.kind === "text") {
      if (place !== "imported") return false;
    } else if (near?.kind === "word" && !KEYWORDS.has(near.value)) return false;
  }
  if (place === "declared") return true;
  const open: CodeToken[] = [];
  for (const token of tokens.slice(0, index)) {
    if (/^[([{]$/.test(token.value)) open.push(token);
    else if (/^[)\]}]$/.test(token.value)) open.pop();
  }
  const listed =
    (!before || before.value === "{" || before.value === "," || before.kind === "word") &&
    (!after || after.value === "}" || after.value === ",");
  if (place === "imported") return listed || (language === "rust" && before?.value === ":");
  if (before) {
    if (before.value === "#" || before.value === "@" || before.value === ":") {
      if (before.value !== ":" || tokens[index - 2]?.value === ":") return false;
    }
    const spread = tokens[index - 2]?.value === "." && tokens[index - 3]?.value === ".";
    if (before.value === "." && !spread) return false;
  }
  if (after) {
    if (after.value === ":" && !(language === "rust" && afterThat?.value === ":")) return false;
    if (after.value === "." && !afterThat) return false;
    if (after.value === "=" && !/^[=>]$/.test(afterThat?.value ?? "")) {
      const spaced = after.at > at + value.length;
      if (index !== 0 || !spaced || tokens.at(-1)!.value === ",") return false;
    }
  }
  if (language === "jsx") {
    const arrow = tokens[index - 2]?.value === "=";
    if (before?.value === ">" && !arrow && after?.value === "<") return false;
    const tag =
      before?.value === "<" || (before?.value === "/" && tokens[index - 2]?.value === "<");
    if (tag && /^[a-z]/.test(value)) return false;
  }
  if (tokens.every(({ kind }) => kind === "word")) {
    // A line of only words can be text, unless a keyword makes it a statement.
    return /^(?:return|throw|yield|await|else)$/.test(tokens[0]!.value) && index > 0;
  }
  const inside = open.at(-1);
  if (inside ? inside.value === "{" && listed : listed) {
    // `{ name }` makes a field with that name, except where JSX shows a value.
    const holder = inside && tokens[tokens.indexOf(inside) - 1];
    return (
      language === "jsx" &&
      inside !== undefined &&
      before === inside &&
      after?.value === "}" &&
      holder !== undefined &&
      /^[=>]$/.test(holder.value) &&
      holder.at + 1 === inside.at
    );
  }
  return true;
}

interface Rename {
  readonly from: string;
  readonly to: string;
  readonly start: number;
  readonly end: number;
  readonly count: { places: number };
  /** Where the new name is given: its own line here, or an import of it. */
  readonly named: ReadonlySet<number>;
  readonly imported: boolean;
}

/** The names a line swaps for others, when that is all that differs in it. */
function swappedNames(before: CodeLine, after: CodeLine) {
  if (before.tokens.length !== after.tokens.length || before.comment !== after.comment) return null;
  if (before.tokens[0]?.at !== after.tokens[0]?.at) return null;
  const swaps: { index: number; from: string; to: string }[] = [];
  for (const [index, old] of before.tokens.entries()) {
    const next = after.tokens[index]!;
    if (old.value === next.value) continue;
    if (old.kind !== "word" || next.kind !== "word" || /^\d/.test(old.value)) return null;
    swaps.push({ index, from: old.value, to: next.value });
  }
  if (swaps.length === 0) return null;
  let code = before.code;
  let moved = -(before.tokens[0]?.at ?? 0);
  for (const { index, from, to } of swaps) {
    const start = before.tokens[index]!.at + moved;
    code = code.slice(0, start) + to + code.slice(start + from.length);
    moved += to.length - from.length;
  }
  return code === after.code ? swaps : null;
}

/** Whether a side still has, or had, something with this name between two rows. */
function hasName(
  reading: FileReading,
  name: string,
  side: "addition" | "deletion",
  start: number,
  end: number,
) {
  for (let row = start; row < end; row += 1) {
    const { kind, hunk } = reading.rows[row]!;
    if ((kind !== "context" && kind !== side) || !reading.text(row).includes(name)) continue;
    const lines = reading.read(hunk);
    if (!lines) return true;
    const { tokens } = lines.get(row)!;
    if (
      tokens.some(({ value }, at) => value === name && tokens[at - 1]?.value !== ".") ||
      // A name inside a filled-in string is still that name.
      tokens.some(
        ({ kind: piece, value }) =>
          piece === "text" && /[$\\]?[({]/.test(value) && value.includes(name),
      )
    ) {
      return true;
    }
  }
  return false;
}

/** With the unchanged lines loaded, the whole file can be asked. */
function wholeFileHasName(reading: FileReading, name: string, side: "addition" | "deletion") {
  const { file, rows } = reading;
  const lines = side === "addition" ? file.additionLines : file.deletionLines;
  const shown = rows.filter(({ kind }) => kind === "context" || kind === side).length;
  if (lines.length <= shown) return false;
  const inDiff = new Set(
    rows.flatMap((row) =>
      row.kind === "context" || row.kind === side
        ? [side === "addition" ? row.newIndex : row.oldIndex]
        : [],
    ),
  );
  const word = new RegExp(`(?<![\\w$.])${name.replaceAll("$", "\\$")}(?![\\w$])`);
  return lines.some((line, at) => !inDiff.has(at) && word.test(line));
}

const baseName = (path: string) => {
  const parts = path.split("/");
  const file = parts.at(-1)!.replace(/\.[^.]*$/, "");
  return /^(?:index|mod|lib|__init__)$/.test(file) ? (parts.at(-2) ?? file) : file;
};

/** The module a line imports from. An import list can take several lines. */
function importedFrom(reading: FileReading, row: number): string | null {
  const text = reading.text(row).trim();
  const single =
    /^(?:import|export)\b.*\bfrom\s+["']([^"']+)["']/.exec(text) ??
    (reading.language === "python" ? /^from\s+([\w.]+)\s+import\b/.exec(text) : null) ??
    (reading.language === "rust" ? /^(?:pub\s+)?use\s+(.+);/.exec(text) : null);
  if (single) return single[1]!;
  if (reading.language !== "js" && reading.language !== "jsx") return null;
  const item = /^(?:type\s+)?[\w$]+(?:\s+as\s+[\w$]+)?,?$/;
  if (!item.test(text)) return null;
  const { kind, hunk } = reading.rows[row]!;
  const { start, end } = reading.hunkRows(hunk);
  const onSide = (at: number) =>
    reading.rows[at]!.kind === "context" || reading.rows[at]!.kind === kind;
  const edge = (step: 1 | -1) => {
    for (let at = row + step; at >= start && at < end; at += step) {
      if (!onSide(at)) continue;
      const line = reading.text(at).trim();
      if (!item.test(line)) return line;
    }
    return "";
  };
  if (!/^(?:import|export)\s+(?:type\s+)?(?:[\w$]+\s*,\s*)?\{$/.test(edge(-1))) return null;
  return /^\}\s*from\s+["']([^"']+)["']/.exec(edge(1))?.[1] ?? null;
}

const importsFile = (source: string, path: string, language: CodeLanguage | null) => {
  const name = baseName(path);
  if (language === "rust") return source.split(/::|[{},\s]+/).includes(name);
  const parts = source.split(language === "python" ? "." : "/");
  return baseName(parts.filter((part) => part !== "").join("/")) === name;
};

function pairedLines(reading: FileReading, segment: Segment) {
  const { deletions, additions } = segment;
  if (deletions.length === 0 || deletions.length !== additions.length) return null;
  const lines = reading.read(reading.rows[segment.start]!.hunk);
  return (
    lines &&
    deletions.map((row, at) => ({
      row,
      nextRow: additions[at]!,
      before: lines.get(row)!,
      after: lines.get(additions[at]!)!,
    }))
  );
}

/** Where a name given at this row can be used: to the end of its block, as far as that shows. */
function localScope(reading: FileReading, row: number, indent: number) {
  const { hunk } = reading.rows[row]!;
  const { end } = reading.hunkRows(hunk);
  for (let at = row; at < end; at += 1) {
    const line = reading.text(at);
    if (line.trim() !== "" && indentOf(line) < indent) return at;
  }
  return end;
}

function isLocal(reading: FileReading, row: number, indent: number) {
  if (reading.language === "js" || reading.language === "jsx") return true;
  const line = reading.text(row).trim();
  if (reading.language === "rust") return line.startsWith("let ");
  if (reading.language !== "swift" || !/^(?:let|var)\b/.test(line)) return false;
  const { start } = reading.hunkRows(reading.rows[row]!.hunk);
  for (let at = row - 1; at >= start; at -= 1) {
    const above = reading.text(at);
    if (above.trim() !== "" && indentOf(above) < indent) return SWIFT_LOCAL_SCOPE.test(above);
  }
  return false;
}

/**
 * Names that were given a new one where they are made. A name swapped only where it is used may
 * as well be another thing, so that stays a change, and so does everything about a rename when
 * the old name is still around or the new one was there before.
 */
function findRenames(
  files: ReadonlyArray<FileReading>,
  open: (file: number, segment: Segment) => boolean,
) {
  const renames = files.map(() => [] as Rename[]);
  const shared: { from: string; to: string; path: string; count: { places: number } }[] = [];
  for (const [index, reading] of files.entries()) {
    const { language, rows } = reading;
    if (!language || !DECLARES[language]) continue;
    for (const segment of reading.segments) {
      if (segment.deletions.length !== segment.additions.length || !open(index, segment)) continue;
      // Reading lines costs more than this look at them.
      if (!segment.deletions.some((row) => declaredName(reading.text(row), language))) continue;
      for (const { row, nextRow, before, after } of pairedLines(reading, segment) ?? []) {
        const old = declaredName(reading.text(row), language);
        const next = declaredName(reading.text(nextRow), language);
        if (!old || !next || old.name === next.name || old.at !== next.at) continue;
        const swaps = swappedNames(before, after);
        if (!swaps?.every(({ from, to }) => from === old.name && to === next.name)) continue;
        const local = old.at > 0;
        if (local && !isLocal(reading, row, old.at)) continue;
        const start = local ? segment.start : 0;
        const end = local ? localScope(reading, segment.start, old.at) : rows.length;
        if (hasName(reading, next.name, "deletion", 0, rows.length)) continue;
        if (hasName(reading, old.name, "addition", start, end)) continue;
        if (wholeFileHasName(reading, next.name, "deletion")) continue;
        if (!local && wholeFileHasName(reading, old.name, "addition")) continue;
        const count = { places: 0 };
        renames[index]!.push({
          from: old.name,
          to: next.name,
          start,
          end,
          count,
          named: new Set([row]),
          imported: false,
        });
        if (!local && (old.exported || language === "python")) {
          shared.push({ from: old.name, to: next.name, path: reading.file.name, count });
        }
      }
    }
  }
  if (shared.length === 0) return renames;
  for (const [index, reading] of files.entries()) {
    const { language, rows } = reading;
    if (!language || !DECLARES[language]) continue;
    for (const segment of reading.segments) {
      if (segment.deletions.length !== segment.additions.length || !open(index, segment)) continue;
      if (
        !segment.deletions.some((row) =>
          shared.some(({ from }) => reading.text(row).includes(from)),
        )
      ) {
        continue;
      }
      for (const { row, nextRow, before, after } of pairedLines(reading, segment) ?? []) {
        const swaps = swappedNames(before, after);
        if (!swaps) continue;
        const source = importedFrom(reading, row);
        if (!source || source !== importedFrom(reading, nextRow)) continue;
        for (const { from, to } of swaps) {
          const rename = shared.find(
            (one) => one.from === from && one.to === to && importsFile(source, one.path, language),
          );
          if (!rename) continue;
          if (hasName(reading, to, "deletion", 0, rows.length)) continue;
          if (hasName(reading, from, "addition", 0, rows.length)) continue;
          if (wholeFileHasName(reading, to, "deletion")) continue;
          if (wholeFileHasName(reading, from, "addition")) continue;
          renames[index]!.push({
            from,
            to,
            start: 0,
            end: rows.length,
            count: rename.count,
            named: new Set([row]),
            imported: true,
          });
        }
      }
    }
  }
  return renames;
}

/** The renames that explain a change whole, or null when anything else differs in it. */
function onlyRenamed(reading: FileReading, segment: Segment, renames: ReadonlyArray<Rename>) {
  const { language } = reading;
  const known = renames.filter(({ start, end }) => start <= segment.start && segment.end <= end);
  if (!language || known.length === 0) return null;
  const used: Rename[] = [];
  for (const { row, before, after } of pairedLines(reading, segment) ?? []) {
    const swaps = swappedNames(before, after);
    if (!swaps) return null;
    for (const { index, from, to } of swaps) {
      const matching = known.filter((rename) => rename.from === from);
      const rename = matching[0];
      if (!rename || matching.some((other) => other.to !== to)) return null;
      const named = matching.find((one) => one.named.has(row));
      const place = !named ? "used" : named.imported ? "imported" : "declared";
      const given = declaredName(reading.text(row), language)?.name === from;
      const first = swaps.find((swap) => swap.from === from)?.index === index;
      const where = place === "declared" && !(given && first) ? "used" : place;
      if (
        !isName(before.tokens, index, language, where) ||
        !isName(after.tokens, index, language, where)
      ) {
        return null;
      }
      used.push(rename);
    }
  }
  return used.length === 0 ? null : used;
}

/** Changes that only rename, respace or comment, each with the words for it. */
export function explainChanges(
  files: ReadonlyArray<ReadableFile>,
  /** Rows already explained, such as a moved block. */
  taken: (file: number, row: number) => boolean,
): ReadonlyArray<ReadonlyArray<ExplainedChange>> {
  const readings = files.map(FileReading.of);
  const open = (file: number, { start, end }: Segment) => {
    for (let row = start; row < end; row += 1) if (taken(file, row)) return false;
    return true;
  };
  const renames = findRenames(readings, open);
  const explained = readings.map((reading, index) => {
    const { language } = reading;
    const found: { segment: Segment; what: ExplainedChange["what"]; used: Rename[] }[] = [];
    if (!language) return found;
    for (const segment of reading.segments) {
      if (!open(index, segment)) continue;
      const before = segment.deletions.map((row) => reading.text(row));
      const after = segment.additions.map((row) => reading.text(row));
      const { hunk } = reading.rows[segment.start]!;
      const used = onlyRenamed(reading, segment, renames[index]!);
      if (used) {
        found.push({ segment, what: "renamed", used });
        continue;
      }
      const lines = (rows: ReadonlyArray<number>) =>
        rows.map((row) => reading.read(hunk)!.get(row)!);
      const read = () => ({ before: lines(segment.deletions), after: lines(segment.additions) });
      const comparable =
        (before.length > 0 && after.length > 0) ||
        [...before, ...after].every((line) => line.trim() === "");
      if (comparable && mayMatch(before, after) && reading.read(hunk)) {
        if (differOnlyInSpacing(before, after, language, read)) {
          found.push({ segment, what: "spacing", used: [] });
          continue;
        }
      }
      if (
        language !== "braces" &&
        language !== "other" &&
        [...before, ...after].some((line) => /\/[/*]|\*|#/.test(line)) &&
        reading.read(hunk)
      ) {
        const { before: old, after: next } = read();
        if (differOnlyInComments(old, next)) found.push({ segment, what: "comments", used: [] });
      }
    }
    for (const { used } of found) for (const { count } of used) count.places += 1;
    return found;
  });
  return explained.map((found) =>
    found.map(({ segment: { start, end }, what, used }) => {
      const names = [...new Map(used.map((rename) => [rename.count, rename])).values()];
      return {
        start,
        end,
        what,
        ...(names.length === 0
          ? {}
          : { names: names.map(({ from, to, count }) => ({ from, to, places: count.places })) }),
      };
    }),
  );
}

/** Spacing cannot be all that differs when the rest of the text is not the same length. */
function mayMatch(before: ReadonlyArray<string>, after: ReadonlyArray<string>) {
  const size = (lines: ReadonlyArray<string>) =>
    lines.reduce((total, line) => total + line.replace(/[\s,]+/g, "").length, 0);
  return size(before) === size(after);
}

// What functions take and give back

const FUNCTION: Partial<Record<CodeLanguage, RegExp>> = {
  js: /^(?:export\s+)?(?:default\s+)?(?:async\s+)?function\*?\s+([\w$]+)\s*(?=[<(])|^(?:export\s+)?const\s+([\w$]+)\s*=\s*(?:async\s*)?(?:function\*?\s*[\w$]*\s*)?(?=[<(])|^(?:(?:public|private|protected|static|async|override|readonly)\s+)*([\w$]+)\s*(?=[<(])/,
  python: /^(?:async\s+)?def\s+(\w+)\s*(?=\()/,
  rust: /^(?:pub(?:\([^)]*\))?\s+)?(?:async\s+|unsafe\s+|const\s+)*fn\s+(\w+)\s*(?=[<(])/,
  swift:
    /^(?:(?:@\w+|public|private|internal|fileprivate|open|final|static|class|override|mutating)\s+)*func\s+(\w+)\s*(?=[<(])/,
};
FUNCTION.jsx = FUNCTION.js!;
const NOT_A_FUNCTION =
  /^(?:if|for|while|switch|catch|return|function|with|super|constructor|await|typeof|new|throw|else|do)$/;
const MOST_SIGNATURE_LINES = 40;
const LONGEST_TYPE = 48;

interface Signature {
  readonly name: string;
  readonly indent: number;
  /** A field is taken out of an object, so its place among the others says nothing. */
  readonly takes: ReadonlyArray<{
    readonly name: string;
    readonly rest: string;
    readonly field?: boolean;
  }>;
  readonly gives: string;
  readonly rows: ReadonlyArray<number>;
}

/** Finds where a bracket closes while the text it is in still grows. Null when it cannot tell. */
function bracketScan(start: number) {
  let depth = 0;
  let at = start;
  return (text: string): number | "open" | null => {
    for (; at < text.length; at += 1) {
      const char = text[at]!;
      if (/["'`]/.test(char)) {
        const end = text.indexOf(char, at + 1);
        if (end < 0) return null;
        at = end;
      } else if (/[([{<]/.test(char)) depth += 1;
      else if (/[)\]}>]/.test(char) && !(char === ">" && /[=-]/.test(text[at - 1]!))) {
        depth -= 1;
        if (depth === 0) return at;
      }
    }
    return "open";
  };
}

function listItems(text: string) {
  const items: string[] = [];
  let depth = 0;
  let start = 0;
  for (let at = 0; at < text.length; at += 1) {
    const char = text[at]!;
    if (/["'`]/.test(char)) {
      const end = text.indexOf(char, at + 1);
      if (end < 0) return null;
      at = end;
    } else if (/[([{<]/.test(char)) depth += 1;
    else if (/[)\]}>]/.test(char) && !(char === ">" && /[=-]/.test(text[at - 1] ?? ""))) depth -= 1;
    else if (char === "," && depth === 0) {
      items.push(text.slice(start, at));
      start = at + 1;
    }
  }
  items.push(text.slice(start));
  return items.map((item) => item.trim()).filter((item) => item !== "");
}

function takenThings(text: string, language: CodeLanguage): Signature["takes"] | null {
  const items = listItems(text);
  if (!items) return null;
  const takes: Signature["takes"][number][] = [];
  for (const item of items) {
    if (language === "rust" && /^&?(?:'\w+\s+)?(?:mut\s+)?self\b/.test(item)) continue;
    if (language === "python" && /^(?:self|cls|\*|\/)$/.test(item)) continue;
    if (item.startsWith("{") && (language === "js" || language === "jsx")) {
      const end = bracketScan(0)(item);
      const fields = typeof end === "number" ? listItems(item.slice(1, end)) : null;
      if (typeof end !== "number" || !fields) return null;
      for (const field of fields) {
        const name = /^(?:\.\.\.)?([\w$]+)/.exec(field)?.[1];
        if (!name) return null;
        takes.push({
          name,
          rest: field.slice(field.indexOf(name) + name.length).trim(),
          field: true,
        });
      }
      const type = item.slice(end + 1).trim();
      if (type !== "") takes.push({ name: "", rest: type });
      continue;
    }
    const name =
      language === "swift"
        ? /^(?:_\s+)?(\w+)/.exec(item)?.[1]
        : /^(?:(?:public|private|protected|readonly|mut)\s+)*(?:\.\.\.|\*{1,2})?([\w$]+)/.exec(
            item,
          )?.[1];
    if (!name) return null;
    takes.push({ name, rest: item.slice(item.indexOf(name) + name.length).trim() });
  }
  return takes;
}

function functionName(line: string, language: CodeLanguage) {
  const match = FUNCTION[language]!.exec(line);
  const name = match?.slice(1).find((group) => group !== undefined);
  if (!match || !name || NOT_A_FUNCTION.test(name)) return null;
  const method = match[3] !== undefined;
  // A call with a function or some text in it is not a method.
  if (method && (line.includes("=>") || /["'`;]/.test(line))) return null;
  const arrow = match[2] !== undefined && !match[0].includes("function");
  return { name, method, arrow, length: match[0].length };
}

/** What a function gives back, "" when it does not say, and null when this is not one. */
function givenBack(rest: string, language: CodeLanguage, arrow: boolean): string | null {
  const pattern = {
    python: /^(?:->\s*(.+?)\s*)?:$/,
    rust: /^(?:->\s*([^{;]+?)\s*)?(?:\bwhere\b.*|\{.*|;)$/,
    swift: /^(?:async\s+)?(?:throws\s+)?(?:->\s*([^{]+?)\s*)?\{.*$/,
    arrow: /^(?::\s*(.+?))?\s*=>/,
    // Or all of it on one line.
    script: /^(?:(?::\s*(.+?))?\s*\{|\{.*\})\s*$/,
  }[
    language === "python" || language === "rust" || language === "swift"
      ? language
      : arrow
        ? "arrow"
        : "script"
  ];
  const match = pattern.exec(rest);
  if (!match) return null;
  // A function that gives back a function can be cut at the wrong arrow.
  return arrow && /[()]/.test(match[1] ?? "") ? "" : (match[1] ?? "").trim();
}

function signatureAt(
  reading: FileReading,
  row: number,
  side: "addition" | "deletion",
  language: CodeLanguage,
): Signature | null {
  const head = reading.text(row).trim();
  const found = functionName(head, language);
  if (!found) return null;
  const { end: last } = reading.hunkRows(reading.rows[row]!.hunk);
  const rows: number[] = [];
  let text = "";
  let at = found.length;
  let scan = bracketScan(at);
  let end = -1;
  for (let next = row; next < last && rows.length < MOST_SIGNATURE_LINES; next += 1) {
    const { kind } = reading.rows[next]!;
    if (kind !== "context" && kind !== side) continue;
    const line = reading.text(next).trim();
    if (/\/\/|\/\*|#\s/.test(line)) return null;
    rows.push(next);
    text += `${line} `;
    while (end < 0) {
      const closes = scan(text);
      if (closes === null) return null;
      if (closes === "open") break;
      if (text[at] === "(") end = closes;
      else {
        at = closes + 1;
        if (text[at] !== "(") return null;
        scan = bracketScan(at);
      }
    }
    if (end < 0) continue;
    const rest = text.slice(end + 1).trim();
    const gives = givenBack(rest, language, found.arrow);
    if (gives === null) {
      if (found.method || rest.length > LONGEST_TYPE * 3) return null;
      continue;
    }
    const takes = takenThings(text.slice(at + 1, end), language);
    return takes && { name: found.name, indent: indentOf(reading.text(row)), takes, gives, rows };
  }
  return null;
}

function compareSignatures(old: Signature, next: Signature, row: number): SignatureChange | null {
  const names = (side: Signature) =>
    side.takes.map(({ name }) => name).filter((name) => name !== "");
  const before = names(old);
  const after = names(next);
  if (new Set(before).size !== before.length || new Set(after).size !== after.length) return null;
  const renamed: { from: string; to: string }[] = [];
  if (old.takes.length === next.takes.length) {
    for (const [at, taken] of old.takes.entries()) {
      const now = next.takes[at]!;
      const { name: from } = taken;
      const { name: to } = now;
      if (
        from !== to &&
        from &&
        to &&
        !taken.field &&
        !now.field &&
        taken.rest === now.rest &&
        !after.includes(from) &&
        !before.includes(to)
      ) {
        renamed.push({ from, to });
      }
    }
  }
  const kept = before.filter((name) => after.includes(name));
  const order = (side: Signature, other: ReadonlyArray<string>) =>
    side.takes.flatMap(({ name, field }) => (!field && other.includes(name) ? [name] : [])).join();
  const rest = (side: Signature, name: string) => side.takes.find((one) => one.name === name)!.rest;
  const change: SignatureChange = {
    name: next.name,
    row,
    added: after.filter((name) => !before.includes(name) && !renamed.some(({ to }) => to === name)),
    dropped: before.filter(
      (name) => !after.includes(name) && !renamed.some(({ from }) => from === name),
    ),
    renamed,
    altered: kept.filter((name) => rest(old, name) !== rest(next, name)),
    reordered: order(old, after) !== order(next, before),
    gives:
      old.gives !== next.gives &&
      old.gives !== "" &&
      next.gives !== "" &&
      Math.max(old.gives.length, next.gives.length) <= LONGEST_TYPE
        ? { from: old.gives, to: next.gives }
        : null,
  };
  const { added, dropped, altered, reordered, gives } = change;
  const any = added.length + dropped.length + altered.length + renamed.length > 0;
  return any || reordered || gives ? change : null;
}

/**
 * Functions that now take or give back something else, by the file their new lines are in. One
 * that moved on the way is followed only between files that share a moved block.
 */
export function findSignatureChanges(
  files: ReadonlyArray<ReadableFile>,
  taken: (file: number, row: number) => boolean,
  moved: (from: number, to: number) => boolean,
): ReadonlyArray<ReadonlyArray<SignatureChange>> {
  interface Place {
    readonly file: number;
    readonly row: number;
  }
  const readings = files.map(FileReading.of);
  const places = { addition: new Map<string, Place[]>(), deletion: new Map<string, Place[]>() };
  for (const [file, reading] of readings.entries()) {
    const { language, rows } = reading;
    if (!language || !FUNCTION[language]) continue;
    for (const [row, { kind }] of rows.entries()) {
      const found = functionName(reading.text(row).trim(), language);
      if (!found) continue;
      for (const side of ["addition", "deletion"] as const) {
        if (kind !== "context" && kind !== side) continue;
        const known = places[side].get(found.name);
        if (known) known.push({ file, row });
        else places[side].set(found.name, [{ file, row }]);
      }
    }
  }
  const changes = files.map(() => [] as SignatureChange[]);
  const isChanged = ({ file }: Place, { rows }: Signature) =>
    rows.some((at) => files[file]!.rows[at]!.kind !== "context" && !taken(file, at));
  for (const [name, after] of places.addition) {
    const before = places.deletion.get(name);
    if (!before) continue;
    for (const next of after) {
      const inFile = ({ file }: Place) => file === next.file;
      const alone = after.filter(inFile).length === 1;
      const old = before.some(inFile)
        ? before.filter(inFile)
        : before.length === 1 && after.length === 1 && moved(before[0]!.file, next.file)
          ? before
          : [];
      if (!alone || old.length !== 1) continue;
      const { language } = readings[next.file]!;
      if (!language || readings[old[0]!.file]!.language !== language) continue;
      const from = signatureAt(readings[old[0]!.file]!, old[0]!.row, "deletion", language);
      const to = signatureAt(readings[next.file]!, next.row, "addition", language);
      if (!from || !to || from.indent !== to.indent) continue;
      if (!isChanged(old[0]!, from) && !isChanged(next, to)) continue;
      const row = old[0]!.file === next.file ? Math.min(old[0]!.row, next.row) : next.row;
      const change = compareSignatures(from, to, row);
      if (change) changes[next.file]!.push(change);
    }
  }
  return changes;
}
