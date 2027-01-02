/** What a folder is called and what it is for, in its own words where it has any. */
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { firstSentence } from "./codeFacts.ts";

/** What a manifest, a README or a list of folders says, about its own folder or about others. */
export interface FolderFacts {
  /** The name other code imports it by. */
  readonly module?: string;
  readonly title?: string;
  readonly about?: string;
  /** Import prefixes and the folders they stand for, from the folder's own place. */
  readonly aliases?: ReadonlyArray<readonly [prefix: string, folder: string]>;
  /** Lines of a guide that say what other folders are. */
  readonly others?: ReadonlyArray<readonly [path: string, about: string]>;
}

const MANIFESTS =
  /(?:^|\/)(?:package\.json|Cargo\.toml|go\.mod|pyproject\.toml|setup\.py|Package\.swift|build\.gradle(?:\.kts)?|pom\.xml|[^/]+\.csproj)$/;
const DESCRIBES =
  /(?:^|\/)(?:package\.json|Cargo\.toml|go\.mod|pyproject\.toml|tsconfig(?:\.app|\.base)?\.json|jsconfig\.json|README\.(?:md|mdx|rst|txt))$/i;
const GUIDE = /^(?:docs\/)?(?:README|AGENTS|CLAUDE|ARCHITECTURE|CONTRIBUTING)\.md$/i;

/** A folder with one of these is a part of its own, never just a shelf. */
export const isManifest = (path: string) => MANIFESTS.test(path);
export const describesFolder = (path: string) => DESCRIBES.test(path) || GUIDE.test(path);

const PackageJson = Schema.fromJsonString(
  Schema.Struct({
    name: Schema.optional(Schema.Unknown),
    description: Schema.optional(Schema.Unknown),
  }),
);
const decodePackage = Schema.decodeUnknownOption(PackageJson);

/** Tells the reader what to do, not what the folder is. */
const INSTRUCTS =
  /^(?:run|see|install|to|use|build|start|if|first|before|you|from|this (?:guide|page|document|file)|make sure|note|add|copy|clone|open)\b/i;

const said = (text: unknown) => (typeof text === "string" ? firstSentence(text) : undefined);

function tomlValue(text: string, key: string): string | undefined {
  const section = /\[(?:package|project|tool\.poetry)\]([\s\S]*?)(?=\n\[|$)/.exec(text)?.[1] ?? "";
  return new RegExp(`^\\s*${key}\\s*=\\s*["']([^"'\\n]+)["']`, "m").exec(section)?.[1];
}

function aliasesOf(text: string): FolderFacts["aliases"] {
  const base = /"baseUrl"\s*:\s*"([^"]+)"/.exec(text)?.[1] ?? ".";
  const block = /"paths"\s*:\s*\{([\s\S]*?)\}/.exec(text)?.[1] ?? "";
  return Array.from(
    block.matchAll(/"([^"]+?)\*?"\s*:\s*\[\s*"([^"]+?)\*?"/g),
    ([, prefix = "", to = ""]) => [prefix, `${base}/${to}`] as const,
  );
}

function readmeFacts(text: string): FolderFacts {
  const plain = text
    .replace(/^---\n[\s\S]*?\n---\n/, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/```[\s\S]*?```/g, "");
  const title = /^#\s+(.+)$/m
    .exec(plain)?.[1]
    ?.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[`*]/g, "")
    .trim();
  const about = plain
    .split(/\n\s*\n/)
    .map((block) => block.trim())
    .filter((block) => !/^(?:#|>|\||<|[-*+]\s|\d+\.\s|!\[|\[!\[)/.test(block))
    .map(firstSentence)
    .find((sentence) => sentence !== undefined && !INSTRUCTS.test(sentence));
  return { ...(title ? { title } : {}), ...(about ? { about } : {}) };
}

function guideLines(text: string): FolderFacts["others"] {
  const listed = Array.from(
    text.matchAll(
      /^\s*(?:[-*]\s+|\|\s*)\**`\.?\/?([\w.@-]+(?:\/[\w.@-]+)*)\/?`\**\s*(?:[-–—:|]|is\b|are\b)\s*(.+)$/gm,
    ),
    ([, path = "", rest = ""]) => {
      const about = firstSentence(rest.split("|")[0] ?? "");
      return about === undefined ? [] : [[path, about] as const];
    },
  ).flat();
  const mentioned = Array.from(
    text.matchAll(/`([\w.@-]+(?:\/[\w.@-]+)+)\/?` (?:is|are) ([^.;\n]+)/g),
    ([, path = "", rest = ""]) => {
      const about = firstSentence(rest);
      return about === undefined ? [] : [[path, about] as const];
    },
  ).flat();
  return [...listed, ...mentioned];
}

export function readFolderFacts(path: string, text: string): FolderFacts {
  const file = path.slice(path.lastIndexOf("/") + 1);
  const others = GUIDE.test(path) ? guideLines(text) : undefined;
  const own = ((): FolderFacts => {
    if (/^readme/i.test(file)) return readmeFacts(text);
    if (file === "package.json") {
      const found = Option.getOrUndefined(decodePackage(text));
      const about = said(found?.description);
      return {
        ...(typeof found?.name === "string" ? { module: found.name } : {}),
        ...(about === undefined ? {} : { about }),
      };
    }
    if (file === "go.mod") {
      const module = /^module\s+(\S+)/m.exec(text)?.[1];
      return module === undefined ? {} : { module };
    }
    if (/^[tj]sconfig/.test(file)) return { aliases: aliasesOf(text) ?? [] };
    if (file.endsWith(".toml")) {
      const module = tomlValue(text, "name");
      const about = said(tomlValue(text, "description"));
      return { ...(module ? { module } : {}), ...(about === undefined ? {} : { about }) };
    }
    return {};
  })();
  return others && others.length > 0 ? { ...own, others } : own;
}

const CAPITALS: Readonly<Record<string, string>> = Object.fromEntries(
  "UI API CLI SSH SQL MCP ACP URL HTTP CSS HTML DB AI SDK IPC RPC VCS OAuth iOS macOS WebSocket GitHub GitLab"
    .split(" ")
    .map((word) => [word.toLowerCase(), word]),
);

/** `client-runtime` and `pullRequest` as a person writes them. */
export function readableName(name: string): string {
  const words = name
    .replace(/^[._]+/, "")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .split(/[\s_-]+/)
    .filter(Boolean)
    .map(
      (word) =>
        CAPITALS[word.toLowerCase()] ?? (/^[A-Z]{2,}$/.test(word) ? word : word.toLowerCase()),
    );
  const [first = name, ...rest] = words;
  const start = /\d|[A-Z]/.test(first) ? first : first.charAt(0).toUpperCase() + first.slice(1);
  return [start, ...rest].join(" ");
}

const TITLE_CHARS = 24;
const wordsOf = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/** The folder's own title, unless that only says its name with more around it. */
export function folderTitle(name: string, title: string | undefined): string {
  const readable = readableName(name);
  if (title === undefined || title.length > TITLE_CHARS) return readable;
  const words = new Set(wordsOf(title));
  return wordsOf(readable).every((word) => words.has(word)) ? readable : title;
}
