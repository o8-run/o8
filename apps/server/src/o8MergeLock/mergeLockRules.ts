/**
 * What oper8's merge lock holds back: the ways an agent's command reaches a project's main branch,
 * and what the agent is told. It stops the ordinary ways, so an agent does not merge by habit; a
 * script that hides its commands is the host's branch rules' to stop.
 */
import type { O8Ask } from "@oper8/contracts/o8Ask";
import type { O8ReviewLoop } from "@oper8/contracts/o8ReviewLoop";

/** `branch` is null for whatever is checked out in `dir`. */
export type GitStep =
  | {
      readonly kind: "merge";
      readonly dir: string;
      readonly repository: string | null;
      readonly number: number | null;
    }
  | {
      readonly kind: "push";
      readonly dir: string;
      readonly repository: string | null;
      readonly branch: string | null;
    }
  | { readonly kind: "push-all"; readonly dir: string; readonly repository: string | null };

const HEREDOC = /<<-?\s*(["']?)(\w+)\1([^\n]*)\n[\s\S]*?\n\s*\2(?=\n|$)/g;

/** The commands of a shell line as words, one list per command. */
const commandsOf = (line: string): ReadonlyArray<ReadonlyArray<string>> => {
  const text = line.replace(HEREDOC, "$3\n").replace(/\\\n/g, " ");
  const commands: string[][] = [[]];
  let word = "";
  let inWord = false;
  let quote = "";
  const endWord = () => {
    if (inWord) commands.at(-1)!.push(word);
    word = "";
    inWord = false;
  };
  for (let at = 0; at < text.length; at++) {
    const char = text[at]!;
    if (quote !== "") {
      if (char === quote) quote = "";
      else if (char === "\\" && quote === '"' && /["\\$`]/.test(text[at + 1] ?? "")) {
        word += text[++at];
      } else word += char;
    } else if (char === "'" || char === '"') {
      quote = char;
      inWord = true;
    } else if (char === "\\") {
      word += text[++at] ?? "";
      inWord = true;
    } else if (char === "#" && !inWord) {
      while (at + 1 < text.length && text[at + 1] !== "\n") at++;
    } else if (/[;&|\n(){}`]/.test(char)) {
      endWord();
      if (commands.at(-1)!.length > 0) commands.push([]);
    } else if (/\s/.test(char)) endWord();
    else {
      word += char;
      inWord = true;
    }
  }
  endWord();
  return commands.filter((command) => command.length > 0);
};

const nameOf = (word: string) => word.slice(word.lastIndexOf("/") + 1);
const joinDir = (dir: string, to: string) =>
  to.startsWith("/") || to.startsWith("~") ? to : `${dir}/${to}`;

/** The value of the first of `names` in `words`, given as the next word or after "=". */
const optionOf = (words: ReadonlyArray<string>, names: ReadonlyArray<string>) => {
  for (const [at, word] of words.entries()) {
    if (names.includes(word)) return words[at + 1] ?? null;
    const name = names.find((candidate) => word.startsWith(`${candidate}=`));
    if (name !== undefined) return word.slice(name.length + 1);
  }
  return null;
};

const GIT_VALUES = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace"]);
const PUSH_VALUES = new Set(["-o", "--push-option", "--receive-pack", "--exec", "--repo"]);
/** Commands that run the command after them. */
const WRAPPERS = new Set(["command", "exec", "env", "sudo", "time", "nohup", "nice", "timeout"]);
const RUNS_LATER = new Set(["perl", "xargs", "caffeinate", "systemd-run", ...WRAPPERS]);
const FORGES = new Set(["git", "gh", "glab"]);
/** Words of the shell itself that a command can stand behind. */
const KEYWORDS = new Set(["if", "then", "elif", "else", "while", "until", "do", "!"]);

const PULL_MERGE = /(?:repos\/([^/\s]+\/[^/\s]+)\/)?pulls\/(\d+)\/merge\b/;
const GRAPHQL_MERGE =
  /\b(mergePullRequest|enablePullRequestAutoMerge|enqueuePullRequest|mergeBranch)\b/;

/** Every step of a shell line that puts something on a remote branch, in order. */
export const gitStepsOf = (line: string, cwd: string): ReadonlyArray<GitStep> => {
  // Nearly every command stops here.
  if (!/\bpush\b|\bmerges?\b|\baccept\b|PullRequest|mergeBranch|refs\/heads/.test(line)) return [];
  const steps: GitStep[] = [];
  let dir = cwd;
  /** What an earlier command of the line checked out, since that is what gets pushed. */
  let checkedOut: string | null = null;
  for (const command of commandsOf(line)) {
    let words = command.slice(
      command.findIndex((word) => !/^\w+=/.test(word) && !KEYWORDS.has(word)),
    );
    if (RUNS_LATER.has(nameOf(words[0] ?? ""))) {
      const at = words.findIndex(
        (word) => FORGES.has(nameOf(word)) || /^(ba|z)?sh$/.test(nameOf(word)),
      );
      words = at === -1 ? words : words.slice(at);
    }
    const [program = "", ...rest] = words;
    const name = nameOf(program);
    if (name === "cd") {
      if (rest[0] !== undefined) dir = joinDir(dir, rest[0]);
      checkedOut = null;
    } else if (/^(ba|z)?sh$/.test(name)) {
      const at = rest.findIndex((word) => /^-\w*c$/.test(word));
      if (at !== -1) steps.push(...gitStepsOf(rest[at + 1] ?? "", dir));
    } else if (name === "git") {
      let at = 0;
      while (rest[at]?.startsWith("-")) at += GIT_VALUES.has(rest[at]!) ? 2 : 1;
      const [subcommand, ...args] = rest.slice(at);
      const folder = optionOf(rest.slice(0, at), ["-C"]);
      const where = folder === null ? dir : joinDir(dir, folder);
      if (subcommand === "checkout" || subcommand === "switch") {
        const branch = args.filter((arg) => !arg.startsWith("-"))[0];
        if (branch !== undefined && !args.includes("--")) checkedOut = branch;
      }
      if (subcommand !== "push" || args.includes("--dry-run") || args.includes("-n")) continue;
      if (args.some((arg) => arg === "--all" || arg === "--branches" || arg === "--mirror")) {
        steps.push({ kind: "push-all", dir: where, repository: null });
        continue;
      }
      const targets: string[] = [];
      for (let next = 0; next < args.length; next++) {
        if (PUSH_VALUES.has(args[next]!)) next++;
        else if (!/^(-|\d*[<>])/.test(args[next]!)) targets.push(args[next]!);
      }
      const refs = targets.slice(1);
      for (const ref of refs.length === 0 ? ["HEAD"] : refs) {
        const to = ref
          .replace(/^\+/, "")
          .split(":")
          .at(-1)!
          .replace(/^refs\/heads\//, "");
        const branch = to === "HEAD" || to === "@" ? checkedOut : to;
        steps.push({ kind: "push", dir: where, repository: null, branch });
      }
    } else if (name === "gh" || name === "glab") {
      const repository = optionOf(rest, ["-R", "--repo"]);
      const text = rest.join(" ");
      const number = (value: string | undefined) => (value === undefined ? null : Number(value));
      const own = /\b(?:pr\s+merge|mr\s+(?:merge|accept))\b(.*)/.exec(text);
      if (own !== null) {
        const url = /([^/\s]+\/[^/\s]+)\/(?:-\/)?(?:pull|merge_requests)\/(\d+)/.exec(own[1]!);
        steps.push({
          kind: "merge",
          dir,
          repository: url?.[1] ?? repository,
          number: number(url?.[2] ?? /(?:^|\s)#?(\d+)(?=\s|$)/.exec(own[1]!)?.[1]),
        });
        continue;
      }
      if (!/^api\b/.test(text) && !/\sapi\s/.test(text)) continue;
      const method = (
        optionOf(rest, ["-X", "--method"]) ??
        /(?:^|\s)-X([A-Za-z]+)(?=\s|$)/.exec(text)?.[1] ??
        ""
      ).toUpperCase();
      const merge = PULL_MERGE.exec(text);
      const ref = /repos\/([^/\s]+\/[^/\s]+)\/git\/refs\/heads\/([^\s?]+)/.exec(text);
      /** GitHub's own call that merges one branch into another. */
      const into = /repos\/([^/\s]+\/[^/\s]+)\/merges(?=\s|$)[\s\S]*?\sbase=(\S+)/.exec(text);
      if (merge !== null && method === "PUT") {
        steps.push({
          kind: "merge",
          dir,
          repository: merge[1] ?? repository,
          number: number(merge[2]),
        });
      } else if (GRAPHQL_MERGE.test(text)) {
        steps.push({ kind: "merge", dir, repository, number: null });
      } else if (ref !== null && (method === "PATCH" || method === "DELETE")) {
        steps.push({ kind: "push", dir, repository: ref[1]!, branch: ref[2]! });
      } else if (into !== null) {
        steps.push({ kind: "push", dir, repository: into[1]!, branch: into[2]! });
      }
    }
  }
  return steps;
};

const names = (title: string, what: string) =>
  new RegExp(`(^|[^\\w/-])${what.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w/-])`, "i").test(
    title,
  );

/** A yes is for now: the project it was given for has moved on a day later. */
const YES_LASTS_MS = 24 * 60 * 60_000;
/** Long enough to try again when the first try failed, too short for a second merge or push. */
const YES_IN_USE_MS = 10 * 60_000;

/**
 * The person's own yes to this one merge or push, given on a card of the same chat and not yet
 * used, by the id of its card. What went ahead without a card has none.
 */
export const yesFor = (
  asks: ReadonlyArray<
    Pick<
      O8Ask,
      "id" | "projectId" | "threadId" | "status" | "action" | "answeredAt" | "withoutCard"
    >
  >,
  by: {
    readonly threadId: string;
    readonly project: { readonly id: string; readonly title: string };
    readonly now: number;
    /** When each yes first opened the lock. */
    readonly used: ReadonlyMap<string, number>;
  },
  to: { readonly merge: number } | { readonly push: string },
): string | null =>
  asks.find((ask) => {
    const { title } = ask.action;
    if (ask.threadId !== by.threadId || ask.status !== "allowed" || ask.withoutCard === true)
      return false;
    if (ask.answeredAt === null || by.now - Date.parse(ask.answeredAt) > YES_LASTS_MS) return false;
    if (by.now - (by.used.get(ask.id) ?? by.now) > YES_IN_USE_MS) return false;
    // The same number or branch exists in other projects too.
    if (ask.projectId !== by.project.id && !names(title, by.project.title)) return false;
    return "merge" in to
      ? /\bmerge/i.test(title) && names(title, `#${to.merge}`)
      : /\bpush/i.test(title) && names(title, to.push);
  })?.id ?? null;

/** Why a pull request does not merge now, and what the agent does about it. */
export const heldMerge = (input: {
  readonly project: string;
  readonly number: number | null;
  readonly loop: Pick<O8ReviewLoop, "status" | "mergesItself"> | undefined;
  /** The chat belongs to another project, so its card has to name this one. */
  readonly away: boolean;
}): string => {
  const { project, number, loop, away } = input;
  const held = `Not merged: in ${project}, agents don't merge pull requests themselves.`;
  if (number === null) return `${held} Name the pull request and use pull_request_merge.`;
  const next = {
    none: "It has no review yet. Link it to this chat and its review starts by itself.",
    failed: "Its review could not finish, so it is the person's turn.",
    itself: "It passed its review and merges by itself. Leave it.",
    waiting: "It waits for the person on its review card. Leave it.",
    going: "Its review is still going and carries on without you. Leave it.",
  };
  const state =
    loop === undefined || loop.status === "closed"
      ? "none"
      : loop.status === "failed"
        ? "failed"
        : loop.status !== "awaiting-approval"
          ? "going"
          : loop.mergesItself === true
            ? "itself"
            : "waiting";
  return `${held} ${next[state]} Only if the person wants it merged without that, put up an o8_ask titled "Merge #${number}${away ? ` in ${project}` : ""}", and merge after their yes.`;
};

export const heldPush = (project: string, branch: string, away: boolean): string =>
  `Not pushed: in ${project}, agents don't push to ${branch}. Push your own branch and open a pull request; it is reviewed from there. Only if the person wants this push anyway, put up an o8_ask titled "Push to ${branch}${away ? ` in ${project}` : ""}", and push after their yes.`;
