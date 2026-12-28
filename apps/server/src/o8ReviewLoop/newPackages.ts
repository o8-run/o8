/**
 * Which outside packages a change brings in. A pull request that adds one, or moves to a release
 * only days old, waits for the owner even where the loop merges on its own.
 *
 * The idea is Feross Aboukhadijeh's: https://x.com/feross/status/2038867034419982449
 */
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { parse as parseToml } from "smol-toml";
import * as YAML from "yaml";

import type * as ProcessRunner from "../processRunner.ts";
import type { PullRequestChange } from "./pullRequestChange.ts";

/** Releases younger than this are the ones a bad publish is still found in. */
export const YOUNG_RELEASE_DAYS = 7;

/** Git pathspecs for every file `readManifest` understands, at any depth. */
export const MANIFEST_PATHSPECS = [
  "package.json",
  "pnpm-workspace.yaml",
  "Cargo.toml",
  "pyproject.toml",
  "requirements*.txt",
  "go.mod",
  "Gemfile",
  "composer.json",
].map((name) => `:(glob)**/${name}`);

/** The files that say which address each package is fetched from. */
export const LOCKFILE_PATHSPECS = [
  "package-lock.json",
  "npm-shrinkwrap.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "bun.lock",
  "Cargo.lock",
  "uv.lock",
  "poetry.lock",
  "Gemfile.lock",
].map((name) => `:(glob)**/${name}`);

type Registry = "npm" | "cargo" | "python" | "go" | "ruby" | "php";

export interface PackageManifest {
  readonly registry: Registry;
  /** The name this file publishes under, which makes it one of the project's own. */
  readonly own: string | null;
  /** Outside packages by the name the registry knows them by, with the version asked for. */
  readonly uses: ReadonlyMap<string, string>;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const table = (value: unknown, ...path: ReadonlyArray<string>): Record<string, unknown> => {
  let current = value;
  for (const key of path) current = isRecord(current) ? current[key] : undefined;
  return isRecord(current) ? current : {};
};
const text = (value: unknown) => (typeof value === "string" ? value : null);

const INSIDE_NPM = /^(?:workspace|file|link|portal):|^\.{0,2}\//;

const isElsewhere = (spec: string) =>
  /^(?:git\b|https?:|github:|gitlab:|bitbucket:|gist:|[\w-]+\/[\w.-]+(?:#|$))/.test(spec);

/**
 * The `overrides` and `resolutions` that swap in a package from another name or an address. A plain
 * version there only settles which release of a package gets installed.
 */
const npmSwaps = (
  overrides: Record<string, unknown>,
  parent = "",
): ReadonlyArray<readonly [string, string]> =>
  Object.entries(overrides).flatMap(([selector, value]) => {
    // `a@>=1>b` and `**/b` both swap `b`, and `.` is the entry it is nested in.
    const last = selector.split(/(?<![@<])>(?![=\d\s])/).at(-1) ?? "";
    const name =
      selector === "."
        ? parent
        : (/(?:@[^/]+\/)?[^/]+$/.exec(last.replace(/(?<=[^/])@[^/]*$/, ""))?.[0] ?? last);
    if (isRecord(value)) return npmSwaps(value, name);
    const spec = text(value);
    return spec !== null && (spec.startsWith("npm:") || isElsewhere(spec)) ? [[name, spec]] : [];
  });

const npmUses = (...groups: ReadonlyArray<Record<string, unknown>>) => {
  const uses = new Map<string, string>();
  for (const [name, value] of groups.flatMap(Object.entries)) {
    const spec = text(value);
    if (spec === null || INSIDE_NPM.test(spec)) continue;
    const alias = /^npm:(@?[^@]+)(?:@(.*))?$/.exec(spec);
    uses.set(alias?.[1] ?? name, alias === null ? spec : (alias[2] ?? ""));
  }
  return uses;
};

const cargoUses = (manifest: Record<string, unknown>) => {
  const uses = new Map<string, string>();
  const groups = [
    manifest,
    table(manifest, "workspace"),
    ...Object.values(table(manifest, "target")).filter(isRecord),
  ].flatMap((from) =>
    ["dependencies", "dev-dependencies", "build-dependencies"].map((kind) => table(from, kind)),
  );
  for (const [name, value] of groups.flatMap(Object.entries)) {
    if (!isRecord(value)) {
      uses.set(name, text(value) ?? "");
      continue;
    }
    if (value["path"] !== undefined) continue;
    uses.set(text(value["package"]) ?? name, text(value["git"]) ?? text(value["version"]) ?? "");
  }
  return uses;
};

const pythonName = (name: string) => name.toLowerCase().replaceAll(/[-_.]+/g, "-");

/** One requirement line: `requests[socks]>=2.31 ; python_version > "3.8"`. */
const pythonUses = (lines: ReadonlyArray<unknown>) => {
  const uses = new Map<string, string>();
  for (const line of lines) {
    const found = /^\s*([A-Za-z0-9][\w.-]*)\s*(?:\[[^\]]*\])?\s*([^;#]*)/.exec(text(line) ?? "");
    if (found !== null) uses.set(pythonName(found[1]!), found[2]!.trim());
  }
  return uses;
};

const pyprojectUses = (manifest: Record<string, unknown>) => {
  const uses = pythonUses(
    [
      table(manifest, "project")["dependencies"],
      ...Object.values(table(manifest, "project", "optional-dependencies")),
      ...Object.values(table(manifest, "dependency-groups")),
      table(manifest, "build-system")["requires"],
    ].flatMap((list) => (Array.isArray(list) ? list : [])),
  );
  const poetry = table(manifest, "tool", "poetry");
  for (const [name, value] of [
    table(poetry, "dependencies"),
    table(poetry, "dev-dependencies"),
    ...Object.values(table(poetry, "group")).map((group) => table(group, "dependencies")),
  ].flatMap(Object.entries)) {
    if (name === "python" || (isRecord(value) && value["path"] !== undefined)) continue;
    uses.set(pythonName(name), text(value) ?? text(table(value)["version"]) ?? "");
  }
  return uses;
};

const linesMatching = (content: string, pattern: RegExp) =>
  new Map(
    content.split("\n").flatMap((line) => {
      const found = pattern.exec(line);
      return found === null ? [] : [[found[1]!, found[2] ?? ""] as const];
    }),
  );

/** The packages a manifest asks for, or null for one that cannot be read. */
export const readManifest = (path: string, content: string): PackageManifest | null => {
  const file = path.slice(path.lastIndexOf("/") + 1);
  try {
    if (file === "package.json") {
      const manifest = table(JSON.parse(content));
      return {
        registry: "npm",
        own: text(manifest["name"]),
        uses: npmUses(
          table(manifest, "peerDependencies"),
          table(manifest, "optionalDependencies"),
          table(manifest, "devDependencies"),
          table(manifest, "dependencies"),
          Object.fromEntries(
            npmSwaps({
              ...table(manifest, "resolutions"),
              ...table(manifest, "pnpm", "overrides"),
              ...table(manifest, "overrides"),
            }),
          ),
        ),
      };
    }
    if (file === "pnpm-workspace.yaml") {
      const manifest = table(YAML.parse(content));
      return {
        registry: "npm",
        own: null,
        uses: npmUses(
          ...Object.values(table(manifest, "catalogs")).filter(isRecord),
          table(manifest, "catalog"),
          Object.fromEntries(npmSwaps(table(manifest, "overrides"))),
        ),
      };
    }
    if (file === "composer.json") {
      const manifest = table(JSON.parse(content));
      const uses = [table(manifest, "require-dev"), table(manifest, "require")]
        .flatMap(Object.entries)
        // Without a vendor it is PHP itself or one of its extensions.
        .filter(([name]) => name.includes("/"));
      return {
        registry: "php",
        own: text(manifest["name"]),
        uses: new Map(uses.map(([name, spec]) => [name, text(spec) ?? ""])),
      };
    }
    if (file === "Cargo.toml") {
      const manifest = table(parseToml(content));
      return {
        registry: "cargo",
        own: text(table(manifest, "package")["name"]),
        uses: cargoUses(manifest),
      };
    }
    if (file === "pyproject.toml") {
      const manifest = table(parseToml(content));
      const own = text(table(manifest, "project")["name"]);
      return {
        registry: "python",
        own: own === null ? null : pythonName(own),
        uses: pyprojectUses(manifest),
      };
    }
    if (file === "go.mod")
      return {
        registry: "go",
        own: /^module\s+(\S+)/m.exec(content)?.[1] ?? null,
        // An indirect one is what another package asked for.
        uses: linesMatching(content, /^\s*(?:require\s+)?([\w.-]+\.\w+\/\S+)\s+(v\S+)\s*$/),
      };
    if (file === "Gemfile")
      return {
        registry: "ruby",
        own: null,
        uses: linesMatching(content, /^\s*gem\s+["']([^"']+)["'](?:\s*,\s*["']([^"']+)["'])?/),
      };
    return { registry: "python", own: null, uses: pythonUses(content.split("\n")) };
  } catch {
    return null;
  }
};

export interface PackageChange {
  readonly registry: Registry;
  readonly name: string;
  /** The exact release the manifest names, when it names one. */
  readonly version: string | null;
  /** The project asked for this package before, at another version. */
  readonly moved: boolean;
  /** It comes from a repository or an address, where no registry vouches for the name. */
  readonly elsewhere: boolean;
}

const NOWHERE: PackageManifest["uses"] = new Map();

/** What one manifest asks for after the change that it did not ask for before. */
export const changesIn = (
  before: PackageManifest | null,
  after: PackageManifest,
): ReadonlyArray<PackageChange> => {
  const had = before?.uses ?? NOWHERE;
  return [...after.uses].flatMap(([name, spec]) =>
    had.get(name) === spec
      ? []
      : [
          {
            registry: after.registry,
            name,
            version: /\d+\.\d+\.\d+(?:-[\w.]+)?/.exec(spec)?.[0] ?? null,
            moved: had.has(name) && !isElsewhere(spec),
            elsewhere: isElsewhere(spec),
          },
        ],
  );
};

const REGISTRIES = new Set([
  "registry.npmjs.org",
  "registry.yarnpkg.com",
  "github.com/rust-lang/crates.io-index",
  "index.crates.io",
  "pypi.org",
  "files.pythonhosted.org",
  "rubygems.org",
]);

/** The lines of a lockfile that say where a package is fetched from, not its home or funding page. */
const FETCHED =
  /^\s*(?:"?resolved"?[: ]|resolution:|tarball:|repo:|remote:|"[^"]+": \["|(?:source|sdist|url) = |\{ url = )/;
const ADDRESS =
  /(?:https?|ssh|git):\/\/(?:[^@/\s"']+@)?([\w.-]+)(?::\d+)?\/?([\w.-]*)\/?([\w.-]*)|\b(github|gitlab|bitbucket):([\w.-]+)\/([\w.-]+)/g;

/** The hosts a lockfile fetches from. On a host with many people's code, the repository too. */
const sourcesOf = (lockfile: string) => {
  const sources = new Set<string>();
  for (const line of lockfile.split("\n")) {
    if (!FETCHED.test(line)) continue;
    for (const [, host, owner, name, forge, forgeOwner, forgeName] of line.matchAll(ADDRESS)) {
      const at =
        host?.replace(/^codeload\./, "") ?? `${forge}.${forge === "bitbucket" ? "org" : "com"}`;
      sources.add(
        /^(?:github|gitlab|bitbucket)\./.test(at)
          ? `${at}/${owner ?? forgeOwner}/${(name ?? forgeName)?.replace(/\.git$/, "")}`
          : at,
      );
    }
  }
  return sources;
};

/** Packages npm's own lockfile fetches under another name than the one they are installed as. */
const renamedIn = (path: string, lockfile: string) => {
  const renamed = new Set<string>();
  if (!/(?:package-lock|npm-shrinkwrap)\.json$/.test(path)) return renamed;
  for (const [at, entry] of Object.entries(table(JSON.parse(lockfile), "packages"))) {
    const name = at.split("node_modules/").at(-1)!;
    const from = /^https?:\/\/[^/]+\/(.+?)\/-\//.exec(text(table(entry)["resolved"]) ?? "")?.[1];
    if (from !== undefined && decodeURIComponent(from) !== name) renamed.add(`${from} as ${name}`);
  }
  return renamed;
};

/**
 * What a lockfile fetches from somewhere it did not before, or null when it can't be read. An
 * install follows the lockfile, so a package swapped only there never shows in a manifest.
 */
export const newSourcesIn = (
  path: string,
  before: string | null,
  after: string,
): ReadonlyArray<string> | null => {
  try {
    const had = new Set([...sourcesOf(before ?? ""), ...renamedIn(path, before ?? "{}")]);
    return [...sourcesOf(after), ...renamedIn(path, after)].filter(
      (source) => !had.has(source) && !REGISTRIES.has(source),
    );
  } catch {
    return null;
  }
};

const agoOf = (days: number) =>
  days < 1 ? "published today" : `published ${days < 2 ? "1 day" : `${Math.floor(days)} days`} ago`;

/**
 * Why the change waits for the owner, or null when nothing in it does. `ageOf` gives the days since
 * a release came out, or null where nobody can tell.
 */
export const heldForPackages = (
  changes: ReadonlyArray<PackageChange>,
  ageOf: (change: PackageChange) => number | null,
): string | null => {
  const young = (change: PackageChange) => {
    const days = ageOf(change);
    return days !== null && days < YOUNG_RELEASE_DAYS ? agoOf(days) : null;
  };
  const added = changes.filter(({ moved }) => !moved);
  if (added.length > 0) {
    const names = added.slice(0, 3).map((change) => {
      const age = young(change);
      return age === null ? change.name : `${change.name} (${age})`;
    });
    const more = added.length - names.length;
    return `It adds ${names.join(", ")}${more > 0 ? ` and ${more} more` : ""}, ${added.length === 1 ? "an outside package" : "outside packages"} this project did not use before, so it waits for you.`;
  }
  const moved = changes.find((change) => young(change) !== null);
  return moved === undefined
    ? null
    : `It moves ${moved.name} to ${moved.version}, ${young(moved)}, so it waits for you.`;
};

const decodeTimes = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.String)),
);
const UNREAD =
  "Its packages could not be compared with the branch it goes into, so it waits for you.";
const DAY_MS = 86_400_000;

/** Why the pull request's packages keep it waiting for the owner, or null when they do not. */
export const packagesHeld = Effect.fn("O8ReviewLoop.packagesHeld")(function* (
  change: PullRequestChange | null,
  runner: ProcessRunner.ProcessRunner["Service"],
) {
  if (change === null) return UNREAD;
  const { read, from, headSha } = change;
  const changedOf = (pathspecs: ReadonlyArray<string>) =>
    read(
      ["diff", "--name-only", "--no-renames", "--diff-filter=d", "-z", from, headSha, "--"].concat(
        pathspecs,
      ),
    ).pipe(Effect.map((paths) => paths?.split("\0").filter(Boolean) ?? null));
  const lockfiles = yield* changedOf(LOCKFILE_PATHSPECS);
  if (lockfiles === null) return UNREAD;
  for (const path of lockfiles) {
    const after = yield* read(["show", `${headSha}:${path}`]);
    if (after === null) return UNREAD;
    const sources = newSourcesIn(path, yield* read(["show", `${from}:${path}`]), after);
    if (sources === null) return UNREAD;
    if (sources.length > 0)
      return `Its lockfile fetches ${sources.slice(0, 3).join(", ")}, which this project did not use before, so it waits for you.`;
  }
  const manifestAt = (commit: string, path: string) =>
    read(["show", `${commit}:${path}`]).pipe(
      Effect.map((content) => (content === null ? null : readManifest(path, content))),
    );
  const changed = yield* changedOf(MANIFEST_PATHSPECS);
  if (changed === null) return UNREAD;
  const changes = new Map<string, PackageChange>();
  for (const path of changed) {
    const after = yield* manifestAt(headSha, path);
    if (after === null) return UNREAD;
    for (const change of changesIn(yield* manifestAt(from, path), after))
      changes.set(`${change.registry}:${change.name}:${change.moved}`, change);
  }
  /** Another manifest at this commit that mentions the package in a way `matches` accepts. */
  const known = Effect.fnUntraced(function* (
    commit: string,
    { name, registry }: PackageChange,
    matches: (manifest: PackageManifest) => boolean,
  ) {
    const grep = ["grep", "-l", "-z", "-i", "-F", "-e", name, commit, "--"];
    const found = yield* read(grep.concat(MANIFEST_PATHSPECS));
    for (const entry of (found ?? "").split("\0").filter(Boolean)) {
      const manifest = yield* manifestAt(commit, entry.slice(commit.length + 1));
      if (manifest?.registry === registry && matches(manifest)) return true;
    }
    return false;
  });
  const outside: Array<PackageChange> = [];
  for (const change of changes.values()) {
    if (
      !change.moved &&
      ((!change.elsewhere && (yield* known(from, change, ({ uses }) => uses.has(change.name)))) ||
        (yield* known(headSha, change, ({ own }) => own === change.name)))
    )
      continue;
    outside.push(change);
  }
  const now = DateTime.toEpochMillis(yield* DateTime.now);
  const ages = new Map(
    yield* Effect.forEach(
      outside.filter(({ registry, version }) => registry === "npm" && version !== null),
      (change) =>
        runner
          .run({
            command: "npm",
            args: ["view", "--global", "--json", `${change.name}@${change.version}`, "time"],
            timeout: "15 seconds",
          })
          .pipe(
            Effect.map(({ stdout }) => decodeTimes(stdout)),
            Effect.orElseSucceed(() => Option.none()),
            Effect.map((times) => {
              const at = Option.isSome(times) ? times.value[change.version!] : undefined;
              const made = at === undefined ? Option.none() : DateTime.make(at);
              return [
                change,
                Option.isSome(made) ? (now - DateTime.toEpochMillis(made.value)) / DAY_MS : null,
              ] as const;
            }),
          ),
      { concurrency: 3 },
    ),
  );
  return heldForPackages(outside, (change) => ages.get(change) ?? null);
});
