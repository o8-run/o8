/** Every file of a project with what it uses found among the others. */
import { type CodeFacts, languageOf, MENTION } from "./codeFacts.ts";
import type { FolderFacts } from "./codeNames.ts";

export interface FileFacts extends CodeFacts {
  readonly path: string;
  readonly folder?: FolderFacts;
}

export interface CodeIndex {
  readonly files: ReadonlyArray<FileFacts>;
  /** For each file, the files or folders of the project it uses. */
  readonly uses: ReadonlyArray<ReadonlyArray<string>>;
  readonly folders: ReadonlyMap<string, FolderFacts>;
}

export const parentOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
export const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const under = (folder: string, rest: string) => (folder === "" ? rest : `${folder}/${rest}`);

/** Joins and settles `.` and `..`. Null when it leaves the project. */
function joined(folder: string, rest: string): string | null {
  const parts = folder === "" ? [] : folder.split("/");
  for (const part of rest.split("/")) {
    if (part === "" || part === ".") continue;
    if (part !== "..") parts.push(part);
    else if (parts.pop() === undefined) return null;
  }
  return parts.join("/");
}

const SCRIPT_ENDS = "ts tsx js jsx mjs cjs mts cts vue svelte astro".split(" ");

/** Knows every file first, so `usesOf` can then be asked file by file, between other work. */
export function prepareIndex(files: ReadonlyArray<FileFacts>): {
  readonly folders: CodeIndex["folders"];
  readonly usesOf: (file: FileFacts) => ReadonlyArray<string>;
} {
  const paths = new Set<string>();
  const dirs = new Set<string>([""]);
  const folders = new Map<string, FolderFacts>();
  const guides = new Map<string, string>();
  const modules = new Map<string, string>();
  const crates = new Map<string, string>();
  const goModules: Array<readonly [module: string, folder: string]> = [];
  const aliases = new Map<string, NonNullable<FolderFacts["aliases"]>>();
  const swiftTypes = new Map<string, string | null>();
  const swiftModules = new Map<string, string>();
  const pythonRoots = new Map<string, Array<string>>();

  for (const { path, folder, declares } of files) {
    paths.add(path);
    for (let dir = parentOf(path); !dirs.has(dir); dir = parentOf(dir)) dirs.add(dir);
    for (const type of declares ?? [])
      swiftTypes.set(type, swiftTypes.has(type) && swiftTypes.get(type) !== path ? null : path);
    if (!folder) continue;
    const dir = parentOf(path);
    const known = folders.get(dir);
    folders.set(dir, { ...folder, ...known });
    for (const [other, about] of folder.others ?? [])
      if (!guides.has(other)) guides.set(other, about);
    if (folder.aliases?.length) aliases.set(dir, [...(aliases.get(dir) ?? []), ...folder.aliases]);
    if (!folder.module) continue;
    if (path.endsWith("go.mod")) goModules.push([folder.module, dir]);
    else if (path.endsWith("Cargo.toml")) crates.set(folder.module.replaceAll("-", "_"), dir);
    else if (!modules.has(folder.module)) modules.set(folder.module, dir);
  }
  // What a guide says of a folder was written for someone new, so it goes first.
  for (const [path, about] of guides)
    if (dirs.has(path)) folders.set(path, { ...folders.get(path), about });
  for (const dir of dirs)
    if (/(?:^|\/)(?:Sources|Packages|Modules)$/.test(parentOf(dir)) || parentOf(dir) === "")
      swiftModules.set(nameOf(dir), dir);
  for (const { path } of files) {
    if (languageOf(path) !== "python") continue;
    const dir = parentOf(path);
    const init = path.endsWith("/__init__.py");
    const root = init ? parentOf(dir) : dir;
    if (paths.has(under(root, "__init__.py"))) continue;
    const name = init ? nameOf(dir) : nameOf(path).replace(/\.py$/, "");
    const roots = pythonRoots.get(name);
    if (!roots) pythonRoots.set(name, [root]);
    else if (!roots.includes(root)) roots.push(root);
  }

  const scriptFile = (base: string | null): string | null => {
    if (base === null) return null;
    if (paths.has(base)) return base;
    const bare = base.replace(/\.[cm]?jsx?$/, "");
    for (const start of bare === base ? [base] : [bare, base])
      for (const end of SCRIPT_ENDS) {
        if (paths.has(`${start}.${end}`)) return `${start}.${end}`;
      }
    for (const end of SCRIPT_ENDS)
      if (paths.has(under(base, `index.${end}`))) return under(base, `index.${end}`);
    return dirs.has(base) && base !== "" ? base : null;
  };

  const script = (from: string, use: string): string | null => {
    const name = use.replace(/[?#].*$/, "") || use;
    const dir = parentOf(from);
    if (name.startsWith(".")) return scriptFile(joined(dir, name));
    const parts = name.split("/");
    const size = name.startsWith("@") && parts.length > 1 ? 2 : 1;
    const home = modules.get(parts.slice(0, size).join("/"));
    if (home !== undefined) {
      const rest = parts.slice(size).join("/");
      if (rest === "") return home;
      return scriptFile(under(home, `src/${rest}`)) ?? scriptFile(under(home, rest)) ?? home;
    }
    for (let at = dir; ; at = parentOf(at)) {
      for (const [prefix, folder] of aliases.get(at) ?? [])
        if (prefix !== "" && name.startsWith(prefix)) {
          const found = scriptFile(joined(at, `${folder}/${name.slice(prefix.length)}`));
          if (found !== null) return found;
        }
      if (at === "") return null;
    }
  };

  /** As far along the names as there are files or folders for them. */
  const along = (start: string, names: ReadonlyArray<string>, end: string): string | null => {
    for (let count = names.length; count > 0; count--) {
      const at = under(start, names.slice(0, count).join("/"));
      if (paths.has(`${at}${end}`)) return `${at}${end}`;
      if (dirs.has(at)) return at;
    }
    return null;
  };

  const python = (from: string, use: string): string | null => {
    const dots = /^\.+/.exec(use)?.[0].length ?? 0;
    const names = use.slice(dots).split(".").filter(Boolean);
    if (dots > 0) {
      let dir = parentOf(from);
      for (let up = 1; up < dots; up++) dir = parentOf(dir);
      return names.length === 0 ? dir || null : along(dir, names, ".py");
    }
    const roots = pythonRoots.get(names[0] ?? "") ?? [];
    const root = roots.find((one) => one === "" || from.startsWith(`${one}/`)) ?? roots[0];
    return root === undefined ? null : along(root, names, ".py");
  };

  const rust = (from: string, use: string): string | null => {
    const [head = "", ...names] = use.split("::");
    const file = nameOf(from);
    const own = /^(?:mod|lib|main)\.rs$/.test(file) ? parentOf(from) : from.replace(/\.rs$/, "");
    if (head === "self") return along(own, names, ".rs");
    if (head === "super") {
      let dir = parentOf(own);
      while (names[0] === "super") {
        names.shift();
        dir = parentOf(dir);
      }
      return along(dir, names, ".rs");
    }
    const crate = [...crates.values()]
      .filter((dir) => dir === "" || from.startsWith(`${dir}/`))
      .toSorted((a, b) => b.length - a.length)[0];
    if (head === "crate")
      return crate === undefined ? null : along(under(crate, "src"), names, ".rs");
    const home = crates.get(head);
    if (home === undefined) return null;
    return along(under(home, "src"), names, ".rs") ?? (home || null);
  };

  const go = (use: string): string | null => {
    for (const [module, folder] of goModules)
      if (use === module || use.startsWith(`${module}/`)) {
        const dir = joined(folder, use.slice(module.length));
        if (dir && dirs.has(dir)) return dir;
      }
    return null;
  };

  const resolve = (from: string, use: string): string | null => {
    switch (languageOf(from)) {
      case "script":
        return script(from, use);
      case "python":
        return python(from, use);
      case "rust":
        return rust(from, use);
      case "go":
        return go(use);
      case "swift":
        return use.startsWith(MENTION)
          ? (swiftTypes.get(use.slice(1)) ?? null)
          : (swiftModules.get(use) ?? null);
      case undefined:
        return null;
    }
  };

  const usesOf = ({ path, uses }: FileFacts) => {
    const found = new Set<string>();
    for (const name of uses) {
      const to = resolve(path, name);
      if (to !== null && to !== path) found.add(to);
    }
    return [...found];
  };
  return { folders, usesOf };
}
