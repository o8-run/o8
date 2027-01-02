/**
 * Reads single lines of code well enough to tell what differs between two of them. A diff shows
 * pieces of a file, so a line whose start or end is somewhere else is marked unsure, and callers
 * leave those alone.
 */
export type CodeLanguage = "js" | "jsx" | "swift" | "rust" | "python" | "braces" | "other";

const LANGUAGES: Readonly<Record<string, CodeLanguage>> = {
  ts: "js",
  mts: "js",
  cts: "js",
  // Plain JavaScript files may hold JSX, where spaces between words are shown to people.
  js: "jsx",
  mjs: "js",
  cjs: "js",
  tsx: "jsx",
  jsx: "jsx",
  swift: "swift",
  rs: "rust",
  py: "python",
  pyi: "python",
  ...Object.fromEntries(
    "json jsonc css scss less java kt go c h cc cpp hpp cs dart scala"
      .split(" ")
      .map((extension) => [extension, "braces" as const]),
  ),
};
/** Files where a space at the end of a line, or an empty line, means something. */
const SPACES_MATTER =
  /(?:^|\/)(?:Makefile|[^/]*\.(?:md|mdx|markdown|mk|diff|patch|csv|tsv|snap))$/i;

export function codeLanguage(path: string): CodeLanguage | null {
  if (SPACES_MATTER.test(path)) return null;
  const extension = /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase();
  return (extension && LANGUAGES[extension]) || "other";
}

export interface CodeToken {
  readonly kind: "word" | "text" | "mark";
  readonly value: string;
  readonly at: number;
}

export interface CodeLine {
  readonly tokens: ReadonlyArray<CodeToken>;
  /** The line without its comments. */
  readonly code: string;
  readonly comment: string;
  readonly sure: boolean;
}

const PIECES =
  /[ \t\r\n\f]+|[\w$\u0080-\uffff]+|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`|\/\/.*|\/\*[^]*?\*\/|[^]/y;
const WORD = /[\w$\u0080-\uffff]/;
const REGEX = /\/(?![*/])(?:[^\\/[\n]|\\.|\[(?:[^\]\\\n]|\\.)*\])+\/[a-z]*/y;
const BEFORE_REGEX = /^(?:return|typeof|case|in|of|do|else|void|throw|new|await|yield)$/;
/** A `//` elsewhere may be part of an address or a pattern. */
const BEFORE_COMMENT = /(?:^|[\s;,(){}[\]])$/;

/** Whether the first lines end a note that began above them, told by the stars in its margin. */
function startsInNote(lines: ReadonlyArray<string>) {
  for (const line of lines) {
    if (!/^\s*\*/.test(line)) return false;
    if (line.includes("*/")) return true;
  }
  return false;
}

/**
 * Reads lines that follow each other, so a comment that spans several is known as one. Stops at the
 * first line it is not sure about.
 */
export function readCodeLines(
  lines: ReadonlyArray<string>,
  language: CodeLanguage,
): ReadonlyArray<CodeLine> {
  const read: CodeLine[] = [];
  const python = language === "python";
  const script = language === "js" || language === "jsx";
  let inComment = !python && startsInNote(lines);
  for (const line of lines) {
    const tokens: CodeToken[] = [];
    let comment = "";
    let code = "";
    let sure = !/"""|'''|\br#*"|#"/.test(line);
    let at = 0;
    if (inComment) {
      const end = line.indexOf("*/");
      at = end < 0 ? line.length : end + 2;
      comment = line.slice(0, at);
      inComment = end < 0;
    }
    while (at < line.length) {
      const char = line[at]!;
      const last = tokens.at(-1);
      let value: string | undefined;
      let kind: CodeToken["kind"] = "mark";
      if (python && char === "#") {
        comment += line.slice(at);
        break;
      }
      if (
        script &&
        char === "/" &&
        (!last ||
          (last.kind === "word" ? BEFORE_REGEX.test(last.value) : !/[)\]}]$/.test(last.value)))
      ) {
        REGEX.lastIndex = at;
        value = REGEX.exec(line)?.[0];
        if (value) kind = "text";
      }
      if (value === undefined && language === "rust" && char === "'" && line[at + 2] !== "'") {
        // A lifetime, unless it is an escaped character.
        if (line[at + 1] !== "\\") value = char;
      }
      if (value === undefined) {
        PIECES.lastIndex = at;
        value = PIECES.exec(line)![0];
        const first = value.charCodeAt(0);
        const quote = first === 34 || first === 39 || first === 96;
        const comments = first === 47 && value.length > 1;
        if (comments && python) value = char;
        else if (comments) {
          if (!BEFORE_COMMENT.test(line.slice(0, at))) sure = false;
          comment += value;
          at += value.length;
          continue;
        } else if (char === "/" && line[at + 1] === "*" && !python) {
          comment += line.slice(at);
          inComment = true;
          break;
        } else if (first <= 32) {
          at += value.length;
          code += value;
          continue;
        } else if (quote) {
          if (value.length > 1) kind = "text";
          else sure = false;
        } else if (value.length > 1 || WORD.test(value)) kind = "word";
      }
      // The start of this comment is out of sight, and so is what the lines above it are.
      if (value === "*" && line[at + 1] === "/") sure = false;
      tokens.push({ kind, value, at });
      code += value;
      at += value.length;
    }
    read.push({ tokens, code: code.trim(), comment: comment.trim(), sure });
    if (!sure) break;
  }
  return read;
}

const same = (a: ReadonlyArray<string>, b: ReadonlyArray<string>) =>
  a.length === b.length && a.every((line, at) => line === b[at]);

const OPERATOR = /^[-+*/%=<>!&|^?:.~@#]$/;
const ENDS_WITH_LINE = /^(?:return|throw|break|continue|yield|async)$/;

/** The tokens in a row with how far apart they stand, where that changes what they mean. */
function meaning(
  lines: ReadonlyArray<CodeLine>,
  language: CodeLanguage,
): ReadonlyArray<string> | null {
  const script = language !== "rust";
  const flat = lines.flatMap(({ tokens }, line) =>
    tokens.map((token) => ({ ...token, line, end: token.at + token.value.length })),
  );
  const parts: string[] = [];
  for (const [index, token] of flat.entries()) {
    const before = flat[index - 1];
    const after = flat[index + 1];
    // Code broken over more lines gets a comma after its last item.
    if (
      script &&
      token.value === "," &&
      after &&
      /^[)\]}]$/.test(after.value) &&
      before &&
      !/^[,[(]$/.test(before.value)
    ) {
      continue;
    }
    if (before) {
      const broken = before.line !== token.line;
      const apart = broken || before.end !== token.at;
      if (broken && (ENDS_WITH_LINE.test(before.value) || /^(?:\+|-)$/.test(token.value))) {
        return null;
      }
      if (OPERATOR.test(before.value) && OPERATOR.test(token.value)) parts.push(apart ? " " : "");
      if (language === "jsx") {
        // Between words and tags a space is something people see.
        if (/^[}>]$/.test(before.value) || /^[{<]$/.test(token.value)) {
          parts.push(broken ? "\n" : apart ? " " : "");
        } else if (!broken) parts.push(apart ? " " : "");
      }
    }
    parts.push(token.value);
  }
  return parts;
}

/** Whether two pieces of code differ only in spaces, tabs and line breaks. */
export function differOnlyInSpacing(
  before: ReadonlyArray<string>,
  after: ReadonlyArray<string>,
  language: CodeLanguage,
  read: () => { readonly before: ReadonlyArray<CodeLine>; readonly after: ReadonlyArray<CodeLine> },
): boolean {
  if (language === "other" || language === "python") {
    // Here the start of a line, and which line it is on, can be part of the code.
    const end = (line: string) => line.replace(/[ \t]*\n?$/, "");
    if (same(before.map(end), after.map(end))) return true;
    return language === "python" && [...before, ...after].every((line) => line.trim() === "");
  }
  const full = (line: string) => line.trim() !== "";
  const trim = (line: string) => line.trim();
  if (same(before.filter(full).map(trim), after.filter(full).map(trim))) return true;
  if (language !== "js" && language !== "jsx" && language !== "rust") return false;
  const lines = read();
  if (![...lines.before, ...lines.after].every(({ comment }) => comment === "")) return false;
  const old = meaning(lines.before, language);
  const next = meaning(lines.after, language);
  return old !== null && next !== null && old.length > 0 && same(old, next);
}

/** Comments that tools read. Changing one can change what the code does. */
const TOOL_COMMENT =
  /@ts-|@jsx|@vite|@license|@preserve|__PURE__|^#!|^\/\/\/\s*<|lint|biome|prettier|istanbul|v8 ignore|c8 ignore|webpack|noqa|pragma|mypy|pyright|ruff|isort|fmt:|type:\s*ignore|swift-tools|swiftformat|sourceMapping|coding[:=]|knip|quarantine/i;

export function differOnlyInComments(
  before: ReadonlyArray<CodeLine>,
  after: ReadonlyArray<CodeLine>,
): boolean {
  const lines = [...before, ...after];
  if (lines.some(({ comment }) => TOOL_COMMENT.test(comment))) return false;
  if (lines.every(({ comment }) => comment === "")) return false;
  const code = (side: ReadonlyArray<CodeLine>) =>
    side.map((line) => line.code).filter((line) => line !== "");
  return same(code(before), code(after));
}
