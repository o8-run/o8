/**
 * Reads a project's code once and after that only what changed. What each file said is kept by
 * git's own name for its content, so a new commit, a restart or a second opening reads next to
 * nothing.
 */
import { WorkspaceEntries } from "../workspace/WorkspaceEntries.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { isCode, readFacts } from "./codeFacts.ts";
import { type FileFacts, prepareIndex } from "./codeIndex.ts";
import { describesFolder, readFolderFacts } from "./codeNames.ts";
import { buildTree, type CodeTree, isHidden } from "./codeView.ts";

/** Raise it when a file's facts are read differently, or old ones stay. */
const VERSION = 1;
/** Beyond this a file is data or built by a machine. */
const LARGEST_FILE = 1_000_000;
const MOST_FILES = 100_000;
const AT_ONCE = 16;
/** Longer without a pause would hold up the chats this server streams. */
const LONGEST_STRETCH_MS = 12;

const optional = Schema.optionalKey;
const Pairs = Schema.Array(Schema.Tuple([Schema.String, Schema.String]));
const KnownFile = Schema.Struct({
  /** Git's name for the content, or its size and time where git has none. */
  id: Schema.String,
  lines: Schema.Number,
  uses: Schema.Array(Schema.String),
  declares: optional(Schema.Array(Schema.String)),
  about: optional(Schema.String),
  folder: optional(
    Schema.Struct({
      module: optional(Schema.String),
      title: optional(Schema.String),
      about: optional(Schema.String),
      aliases: optional(Pairs),
      others: optional(Pairs),
    }),
  ),
});
type KnownFile = typeof KnownFile.Type;
const KnownFiles = Schema.fromJsonString(
  Schema.Struct({
    version: Schema.Literal(VERSION),
    files: Schema.Record(Schema.String, KnownFile),
  }),
);
const decodeKnown = Schema.decodeUnknownEffect(KnownFiles);
const encodeKnown = Schema.encodeEffect(KnownFiles);

export type Known = ReadonlyMap<string, KnownFile>;

/** Neither code nor a file that says what its folder is: it counts, but is not read. */
const NOT_READ: KnownFile = { id: "", lines: 0, uses: [] };
const isRead = (path: string) => isCode(path) || describesFolder(path);

const entries = (output: string) => output.split("\0").filter((entry) => entry !== "");

export const makeCodeReader = Effect.fn("O8CodeMap.makeCodeReader")(function* (cacheDir: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const vcs = yield* VcsProcess.VcsProcess;
  const workspace = yield* WorkspaceEntries;

  const git = (root: string, args: ReadonlyArray<string>) =>
    vcs.run({
      operation: "O8CodeMap.list",
      command: "git",
      args: [
        "--no-optional-locks",
        ...VcsProcess.WORKSPACE_GIT_HARDENED_CONFIG_ARGS,
        "ls-files",
        "-z",
        ...args,
      ],
      cwd: root,
      maxOutputBytes: 64_000_000,
    });

  /** Its files, each with git's name for what it holds, or null where only the disk knows. */
  const listFiles = Effect.fn("O8CodeMap.listFiles")(function* (root: string) {
    const files = new Map<string, string | null>();
    const add = (file: string, id: string | null) => {
      if (!isHidden(file) && !file.endsWith("/") && files.size < MOST_FILES) files.set(file, id);
    };
    const listed = yield* Effect.all(
      [
        git(root, ["--stage"]),
        git(root, ["-t", "--modified", "--deleted", "--others", "--exclude-standard"]),
      ],
      { concurrency: 2 },
    ).pipe(Effect.option);
    if (Option.isNone(listed)) {
      const { entries: found } = yield* workspace.list({ cwd: root });
      for (const entry of found) if (entry.kind === "file" && !entry.ignored) add(entry.path, null);
      return files;
    }
    const [staged, unsaved] = listed.value;
    for (const entry of entries(staged.stdout)) {
      const [mode = "", id = ""] = entry.split(/[ \t]/, 2);
      // A link or another repository inside this one has no code of its own to count.
      if (mode.startsWith("100")) add(entry.slice(entry.indexOf("\t") + 1), id);
    }
    const gone: Array<string> = [];
    for (const entry of entries(unsaved.stdout)) {
      const file = entry.slice(2);
      if (entry.startsWith("R")) gone.push(file);
      else if (entry.startsWith("?") || files.has(file)) add(file, null);
    }
    for (const file of gone) files.delete(file);
    return files;
  });

  const readOne = Effect.fnUntraced(function* (
    root: string,
    file: string,
    id: string | null,
    before: KnownFile | undefined,
  ) {
    const full = path.join(root, file);
    const info = yield* fs.stat(full);
    const now = id ?? `${info.size}:${Option.getOrUndefined(info.mtime)?.getTime() ?? 0}`;
    if (before?.id === now) return before;
    if (info.type !== "File" || Number(info.size) > LARGEST_FILE) return { ...NOT_READ, id: now };
    const text = yield* fs.readFileString(full);
    return {
      id: now,
      ...(isCode(file) ? readFacts(file, text) : { lines: 0, uses: [] }),
      ...(describesFolder(file) ? { folder: readFolderFacts(file, text) } : {}),
    } satisfies KnownFile;
  });

  /** What the project's files say now, or `before` itself when nothing changed. */
  const read = Effect.fn("O8CodeMap.read")(function* (root: string, before: Known) {
    const listed = yield* listFiles(root);
    const now = new Map<string, KnownFile>();
    const unsure: Array<readonly [file: string, id: string | null]> = [];
    for (const [file, id] of listed) {
      const known = before.get(file);
      if (!isRead(file)) now.set(file, NOT_READ);
      else if (known !== undefined && known.id === id) now.set(file, known);
      else {
        // Holds its place, so the order of the files is git's whatever is read first.
        now.set(file, known ?? NOT_READ);
        unsure.push([file, id]);
      }
    }
    let changed = now.size !== before.size || [...now.keys()].some((file) => !before.has(file));
    yield* Effect.forEach(
      unsure,
      ([file, id]) =>
        readOne(root, file, id, before.get(file)).pipe(
          Effect.option,
          Effect.map((found) => {
            // Gone or not readable since git listed it.
            if (Option.isNone(found)) now.delete(file);
            else now.set(file, found.value);
            if (Option.getOrUndefined(found) !== before.get(file)) changed = true;
          }),
        ),
      { concurrency: AT_ONCE, discard: true },
    );
    return changed ? now : before;
  });

  const draw = Effect.fn("O8CodeMap.draw")(function* (known: Known) {
    const files = Array.from(known, ([file, facts]): FileFacts => ({ path: file, ...facts }));
    const { folders, usesOf } = prepareIndex(files);
    const uses: Array<ReadonlyArray<string>> = [];
    let since = yield* Clock.currentTimeMillis;
    for (const file of files) {
      uses.push(usesOf(file));
      if (uses.length % 64 !== 0) continue;
      const at = yield* Clock.currentTimeMillis;
      if (at - since < LONGEST_STRETCH_MS) continue;
      yield* Effect.yieldNow;
      since = yield* Clock.currentTimeMillis;
    }
    return buildTree({ files, uses, folders }) satisfies CodeTree;
  });

  const cacheFile = (key: string) => path.join(cacheDir, `${key.replace(/[^\w-]/g, "_")}.json`);

  return {
    read,
    draw,
    /** What an earlier life of the server read. */
    recall: (key: string): Effect.Effect<Known> =>
      fs.readFileString(cacheFile(key)).pipe(
        Effect.flatMap(decodeKnown),
        Effect.map(({ files }) => new Map(Object.entries(files))),
        Effect.orElseSucceed(() => new Map()),
      ),
    keep: Effect.fn("O8CodeMap.keep")(function* (key: string, known: Known) {
      const file = cacheFile(key);
      const json = yield* encodeKnown({ version: VERSION, files: Object.fromEntries(known) });
      yield* fs.makeDirectory(cacheDir, { recursive: true });
      yield* fs.writeFileString(`${file}.tmp`, json);
      yield* fs.rename(`${file}.tmp`, file);
    }),
  };
});
