/** What one file says about itself, read by rule: its length, what it uses, and its opening line. */

export interface CodeFacts {
  readonly lines: number;
  /** The names it uses, as its language writes them. */
  readonly uses: ReadonlyArray<string>;
  /** The types a Swift file declares: Swift files use each other without an import. */
  readonly declares?: ReadonlyArray<string>;
  readonly about?: string;
}

export type Language = "script" | "python" | "go" | "rust" | "swift";

const LANGUAGES: Readonly<Record<string, Language>> = {
  ts: "script",
  tsx: "script",
  mts: "script",
  cts: "script",
  js: "script",
  jsx: "script",
  mjs: "script",
  cjs: "script",
  vue: "script",
  svelte: "script",
  astro: "script",
  py: "python",
  go: "go",
  rs: "rust",
  swift: "swift",
};

/** Written by people and run by a machine. Data, pictures and prose have no lines of code. */
const OTHER_CODE = new Set(
  "c cc cpp cxx h hh hpp m mm cs java kt kts rb php scala clj ex exs erl hs ml dart lua r jl zig nim sh bash zsh fish ps1 sql css scss sass less html htm graphql gql proto tf nix gradle groovy pl".split(
    " ",
  ),
);

const extensionOf = (path: string) =>
  /\.([^./]+)$/.exec(path.slice(path.lastIndexOf("/") + 1))?.[1]?.toLowerCase() ?? "";
export const languageOf = (path: string): Language | undefined => LANGUAGES[extensionOf(path)];
export const isCode = (path: string) =>
  languageOf(path) !== undefined || OTHER_CODE.has(extensionOf(path));

// Each repeat has a limit: a project can hold any file, and these read all of it at once.
const SCRIPT_USE = /(?:\bfrom|\bimport|\brequire)\s{0,40}\(?\s{0,40}["'`]([^"'`\n$]{1,1000})["'`]/g;
const PYTHON_FROM =
  /^[ \t]{0,200}from[ \t]{1,40}([.\w]{1,1000})[ \t]{1,40}import[ \t]{1,40}(\([^)]{0,20000}\)|[^\n#]+)/gm;
const PYTHON_IMPORT = /^[ \t]{0,200}import[ \t]{1,40}([\w., \t]+)/gm;
const GO_IMPORTS =
  /^import[ \t]{1,40}(?:\(([^)]{0,100000})\)|(?:[\w.]{1,1000}[ \t]{1,40})?("[^"\n]{1,1000}"))/gm;
const RUST_USE =
  /^[ \t]{0,200}(?:pub(?:\([^)]{0,200}\))?[ \t]{1,40})?use[ \t]{1,40}([^;]{1,20000});/gm;
const RUST_MOD =
  /^[ \t]{0,200}(?:pub(?:\([^)]{0,200}\))?[ \t]{1,40})?mod[ \t]{1,40}(\w{1,1000})[ \t]{0,40};/gm;
const SWIFT_IMPORT =
  /^[ \t]{0,200}(?:@\w{1,200}[ \t]{1,40}){0,8}import[ \t]{1,40}(?:\w{1,1000}[ \t]{1,40})?(\w+)/gm;
const SWIFT_DECLARES = /\b(?:class|struct|enum|protocol|actor|typealias)[ \t]{1,40}([A-Z]\w+)/g;
const SWIFT_NAME = /\b[A-Z][A-Za-z0-9]{2,}\b/g;
/** Marks a type name a Swift file mentions, apart from the modules it imports. */
export const MENTION = "^";
const MOST_USES = 400;
const DEEPEST_USE = 12;

const all = (text: string, pattern: RegExp) =>
  Array.from(text.matchAll(pattern), (match) => match[1] ?? "");

/** `a::{b, c::{d, e}}` is `a::b`, `a::c::d` and `a::c::e`. */
function rustPaths(use: string, within = 0): ReadonlyArray<string> {
  const text = use
    .replace(/\s+/g, " ")
    .replace(/ as \w+/g, "")
    .replaceAll(" ", "");
  const open = text.indexOf("{");
  if (open < 0) return [text.replace(/::\*$/, "")];
  const head = text.slice(0, open);
  const paths: Array<string> = [];
  let depth = 0;
  let from = open + 1;
  for (let at = open + 1; at < text.length && paths.length < MOST_USES; at++) {
    const char = text[at];
    if (char === "{") depth++;
    if ((char === "," && depth === 0) || (char === "}" && depth === 0)) {
      const part = text.slice(from, at);
      if (part === "self") paths.push(head.replace(/::$/, ""));
      else if (part && within < DEEPEST_USE) paths.push(...rustPaths(head + part, within + 1));
      from = at + 1;
      if (char === "}") break;
    } else if (char === "}") depth--;
  }
  return paths;
}

function usesOf(language: Language, text: string): ReadonlyArray<string> {
  switch (language) {
    case "script":
      return all(text, SCRIPT_USE).filter((name) => !name.startsWith("node:"));
    case "python":
      return [
        ...Array.from(text.matchAll(PYTHON_FROM), ([, module = "", names = ""]) =>
          names
            .replace(/[()]/g, "")
            .split(",")
            .map((name) => name.trim().split(/\s/)[0] ?? "")
            .filter((name) => /^\w+$/.test(name))
            .map((name) => `${module}${module.endsWith(".") ? "" : "."}${name}`)
            .concat(module),
        ).flat(),
        ...all(text, PYTHON_IMPORT).flatMap((names) =>
          names.split(",").map((name) => name.trim().split(/\s/)[0] ?? ""),
        ),
      ];
    case "go":
      return Array.from(text.matchAll(GO_IMPORTS), ([, block, one]) =>
        all(block ?? one ?? "", /"([^"\n]+)"/g),
      ).flat();
    case "rust":
      return [
        ...all(text, RUST_MOD).map((name) => `self::${name}`),
        ...all(text, RUST_USE).flatMap((use) => rustPaths(use)),
      ];
    case "swift":
      return [
        ...all(text, SWIFT_IMPORT),
        ...Array.from(text.matchAll(SWIFT_NAME), ([name]) => `${MENTION}${name}`),
      ];
  }
}

const NOT_ABOUT =
  /copyright|licen[sc]e|spdx|eslint|oxlint|prettier|generated|ts-(?:no|ex|ig)|@(?:flow|jsx|vitest|file|package)|^#!|coding[:=]|swift-tools|noqa|pragma|^[-=*#\s]*$/i;

/** The first sentence of the comment a file opens with, unless it is a licence or a tool's mark. */
function aboutOf(language: Language, text: string): string | undefined {
  const start = text.slice(0, 3000);
  const block =
    language === "python"
      ? /^(?:\s*#[^\n]*\n)*\s*(?:"""|''')([\s\S]*?)(?:"""|''')/.exec(start)
      : /^(?:\s*\/\/[^\n]*\n)*\s*\/\*+([\s\S]*?)\*\//.exec(start);
  const line = language === "python" ? /^\s*((?:#[^\n]*\n)+)/ : /^\s*((?:\/\/[^\n]*\n[ \t]*)+)/;
  for (const found of [block?.[1], line.exec(start)?.[1]]) {
    if (!found) continue;
    const rows = found.split("\n").map((row) => row.replace(/^\s*(?:\/\/[/!]?|#+|\*)?\s?/, ""));
    const kept = rows.filter((row) => !NOT_ABOUT.test(row.trim()));
    const said = firstSentence(kept.join(" "));
    if (said) return said;
  }
  return undefined;
}

const ABOUT_CHARS = 140;

/** One plain sentence out of Markdown or a comment, or undefined when there is none. */
export function firstSentence(text: string): string | undefined {
  const plain = text
    .slice(0, 4000)
    .replace(/!\[[^\]]*\]\([^)]*\)|<[^>]+>/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[`*]|\{@link\s+([^}]*)\}/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
  const first = /^.*?[.!?](?=\s|$)/.exec(plain)?.[0] ?? plain;
  const sentence = first.charAt(0).toUpperCase() + first.slice(1);
  // A question or the start of a list does not say what something is.
  if (!/\p{L}{2,}.*\s/u.test(sentence) || /[:?]$/.test(sentence)) return undefined;
  if (sentence.length <= ABOUT_CHARS) return sentence.replace(/\.$/, "");
  return `${sentence.slice(0, ABOUT_CHARS).replace(/\s+\S*$/, "")}…`;
}

export function readFacts(path: string, text: string): CodeFacts {
  let lines = text.length === 0 || text.endsWith("\n") ? 0 : 1;
  for (let at = text.indexOf("\n"); at >= 0; at = text.indexOf("\n", at + 1)) lines++;
  const language = languageOf(path);
  if (language === undefined) return { lines, uses: [] };
  const about = aboutOf(language, text);
  return {
    lines,
    uses: [...new Set(usesOf(language, text))].filter(Boolean).slice(0, MOST_USES),
    ...(language === "swift" ? { declares: [...new Set(all(text, SWIFT_DECLARES))] } : {}),
    ...(about === undefined ? {} : { about }),
  };
}
