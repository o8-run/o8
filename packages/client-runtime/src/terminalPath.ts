import * as Effect from "effect/Effect";

const WINDOWS_PATH = /^(?:[a-z]:[\\/]|\\\\)/i;
// A newline would send the line and an escape would drive the shell, quoted or not.
const CONTROL = /\p{Cc}/u;
// Marks are part of names typed on a Mac, where accents are often stored apart from the letter.
const PLAIN_POSIX = /^[\p{L}\p{M}\p{N}_@%+:,./-][\p{L}\p{M}\p{N}_@%+=:,./-]*$/u;
const PLAIN_WINDOWS = /^[\p{L}\p{M}\p{N}_:.\\/-]+$/u;

function quote(path: string, windows: boolean): string {
  if ((windows ? PLAIN_WINDOWS : PLAIN_POSIX).test(path)) return path;
  if (!windows) return `'${path.replaceAll("'", "'\\''")}'`;
  // PowerShell runs what `$` and backticks stand for inside double quotes; cmd.exe knows no others.
  return /[$`]/.test(path) ? `'${path.replaceAll("'", "''")}'` : `"${path}"`;
}

const segments = (path: string) => path.split(/[\\/]/).filter((part) => part !== "");

function startsWith(path: readonly string[], start: readonly string[]): boolean {
  return start.length <= path.length && start.every((part, index) => part === path[index]);
}

/**
 * What to type for a project entry: from the shell's folder when that is known and in line with
 * the project, the full path otherwise. Null when typing the name could run something.
 */
export function terminalPathText(input: {
  /** The folder `path` starts from. */
  readonly root: string;
  readonly path: string;
  readonly shellCwd: string | null;
}): string | null {
  const windows = WINDOWS_PATH.test(input.root);
  const separator = windows ? "\\" : "/";
  const root = segments(input.root);
  const target = [...root, ...(windows ? segments(input.path) : input.path.split("/"))].filter(
    (part) => part !== "",
  );
  const shell = input.shellCwd === null ? null : segments(input.shellCwd);
  let text: string;
  if (shell !== null && (startsWith(shell, root) || startsWith(root, shell))) {
    let shared = 0;
    while (shared < shell.length && shared < target.length && shell[shared] === target[shared]) {
      shared += 1;
    }
    text = [...shell.slice(shared).map(() => ".."), ...target.slice(shared)].join(separator) || ".";
    // A command would read a leading dash as an option.
    if (text.startsWith("-")) text = `.${separator}${text}`;
  } else {
    const head = windows ? (/^\\\\/.exec(input.root)?.[0] ?? "") : "/";
    text = head + target.join(separator);
  }
  return CONTROL.test(text) ? null : quote(text, windows);
}

/** `terminalPathText` for a shell folder still being looked up; a slow answer counts as unknown. */
export async function terminalPathTextWhenLocated(input: {
  readonly root: string;
  readonly path: string;
  readonly shellCwd: Promise<string | null>;
}): Promise<string | null> {
  const shellCwd = await Effect.promise(() => input.shellCwd.catch(() => null)).pipe(
    Effect.timeout("2500 millis"),
    Effect.orElseSucceed(() => null),
    Effect.runPromise,
  );
  return terminalPathText({ ...input, shellCwd });
}
