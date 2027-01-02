import * as Option from "effect/Option";

export type JoinPath = (first: string, ...segments: string[]) => string;

function normalizeConfiguredBaseDir(oper8Home: Option.Option<string>): Option.Option<string> {
  if (Option.isNone(oper8Home)) {
    return Option.none();
  }
  const trimmed = oper8Home.value.trim();
  return trimmed.length > 0 ? Option.some(trimmed) : Option.none();
}

export function resolveDesktopBaseDir(input: {
  readonly homeDirectory: string;
  readonly joinPath: JoinPath;
  readonly oper8Home: Option.Option<string>;
}): string {
  const configured = normalizeConfiguredBaseDir(input.oper8Home);
  // `~/.o8` belongs to o8 Classic.
  if (Option.isNone(configured)) {
    return input.joinPath(input.homeDirectory, ".oper8");
  }
  const baseDir = configured.value;
  // Same rule as the server's resolveBaseDir, or the two would keep their state in different folders.
  if (baseDir === "~") return input.homeDirectory;
  if (baseDir.startsWith("~/") || baseDir.startsWith("~\\")) {
    return input.joinPath(input.homeDirectory, baseDir.slice(2));
  }
  return baseDir;
}

export function resolveDesktopStateDir(input: {
  readonly baseDir: string;
  readonly isDevelopment: boolean;
  readonly joinPath: JoinPath;
  readonly oper8Home: Option.Option<string>;
}): string {
  const useDevSubdir =
    input.isDevelopment && Option.isNone(normalizeConfiguredBaseDir(input.oper8Home));
  return input.joinPath(input.baseDir, useDevSubdir ? "dev" : "userdata");
}
