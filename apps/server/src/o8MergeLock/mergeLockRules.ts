/**
 * What oper8's merge lock holds back: the ways an agent's command reaches a project's main branch,
 * and what the agent is told. It stops the ordinary ways, so an agent does not merge by habit; a
 * script that hides its commands is the host's branch rules' to stop.
 */
import type { O8Ask } from "@oper8/contracts/o8Ask";
import type { O8ReviewLoop } from "@oper8/contracts/o8ReviewLoop";

/**
 * `branch` is null for whatever is checked out in `dir`. `unsure` is a name that `git checkout` was
 * given, which can be a file as well. `unclear` is a branch only the shell will know.
 */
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
      readonly unsure?: true;
      readonly unclear?: true;
    }
  | { readonly kind: "push-all"; readonly dir: string; readonly repository: string | null };

/** The branch that is checked out, asked for in the line itself. */
const CURRENT_BRANCH =
  /\$\(\s*git (?:branch --show-current|rev-parse --abbrev-ref HEAD|symbolic-ref --short HEAD)\s*\)|`git (?:branch --show-current|rev-parse --abbrev-ref HEAD|symbolic-ref --short HEAD)`/g;
const HEREDOC = /<<-?\s*(["']?)(\w+)\1([^\n]*)\n[\s\S]*?\n\s*\2(?=\n|$)/g;

/** The commands of a shell line as words, one list per command. */
const commandsOf = (line: string): ReadonlyArray<ReadonlyArray<string>> => {
  const text = line.replace(HEREDOC, "$3\n").replace(/\\\n/g, " ").replace(CURRENT_BRANCH, "HEAD");
  const commands: string[][] = [[]];
  let word = "";
  let inWord = false;
  let quote = "";
  let inTicks = false;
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
    } else if (
      /[;&|\n()`]/.test(char) ||
      (/[{}]/.test(char) && !inWord && !/\w/.test(text[at + 1] ?? ""))
    ) {
      // What stands in backticks is filled in here, as with "$(".
      if (char === "`" && (inTicks = !inTicks)) {
        word += "$";
        inWord = true;
      }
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
const joinDir = (dir: string, given: string) => {
  const to = given.replace(/^\$HOME(?=\/|$)/, "~");
  return to.startsWith("/") || to.startsWith("~") ? to : `${dir}/${to}`;
};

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

/** What only the shell fills in, or a pattern that stands for many names. */
const FILLED_IN = /[$`*?[]/;
const branchNamed = (branch: string | null) =>
  branch !== null && FILLED_IN.test(branch) && !branch.startsWith("refs/tags/")
    ? { branch: null, unclear: true as const }
    : { branch };
/** The repository a command names. One the shell or `gh` fills in is taken for the folder's own. */
const repositoryNamed = (repository: string | null | undefined) =>
  repository === undefined || repository === null || /[${]/.test(repository) ? null : repository;

const REPOSITORY = String.raw`repos\/([^/\s]+\/[^/\s]+|\$[^/\s]+)`;
const PULL_MERGE = new RegExp(
  String.raw`(?:${REPOSITORY}\/)?pulls\/(\d+|[^/\s]*\$[^/\s]*)\/merge\b`,
);
const REF = new RegExp(String.raw`${REPOSITORY}\/git\/refs\/heads\/([^\s?]+)`);
/** GitHub's own call that merges one branch into another. */
const INTO = new RegExp(String.raw`${REPOSITORY}\/merges(?=\s|$)`);
/** GitHub's call that commits one file, to the default branch unless it names another. */
const FILE = new RegExp(String.raw`${REPOSITORY}\/contents\/`);
const GRAPHQL_MERGE =
  /\b(mergePullRequest|enablePullRequestAutoMerge|enqueuePullRequest|mergeBranch)\b/;
const GRAPHQL_PUSH = /\b(createCommitOnBranch|updateRefs?)\b/;

/** Every step of a shell line that puts something on a remote branch, in order. */
export const gitStepsOf = (line: string, cwd: string): ReadonlyArray<GitStep> => {
  // Nearly every command stops here.
  if (
    !/\bpush\b|\bmerges?\b|\baccept\b|PullRequest|mergeBranch|refs\/heads|\/contents\/|OnBranch|updateRef/.test(
      line,
    )
  )
    return [];
  const steps: GitStep[] = [];
  let dir = cwd;
  /** What an earlier command of the line checked out, since that is what gets pushed. */
  let checkedOut: string | null = null;
  let unsure = false;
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
        if (branch !== undefined && !args.includes("--")) {
          checkedOut = branch;
          unsure = subcommand === "checkout" && !args.some((arg) => /^-[bB]/.test(arg));
        }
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
          .replace(/^(?:refs\/)?heads\//, "");
        const here = to === "HEAD" || to === "@";
        const branch = here ? checkedOut : to;
        steps.push({
          kind: "push",
          dir: where,
          repository: null,
          // A remote the shell fills in can hold the branch as well.
          ...(FILLED_IN.test(targets[0] ?? "") ? branchNamed("$") : branchNamed(branch)),
          ...(here && checkedOut !== null && unsure && !FILLED_IN.test(checkedOut)
            ? { unsure }
            : {}),
        });
      }
    } else if (name === "gh" || name === "glab") {
      const repository = repositoryNamed(optionOf(rest, ["-R", "--repo"]));
      const text = rest.join(" ");
      const number = (value: string | undefined) => Number(value) || null;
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
      const ref = REF.exec(text);
      const into = INTO.exec(text);
      const file = FILE.exec(text);
      if (merge !== null && method === "PUT") {
        steps.push({
          kind: "merge",
          dir,
          repository: repositoryNamed(merge[1]) ?? repository,
          number: number(merge[2]),
        });
      } else if (GRAPHQL_MERGE.test(text)) {
        steps.push({ kind: "merge", dir, repository, number: null });
      } else if (ref !== null && (method === "PATCH" || method === "DELETE")) {
        steps.push({
          kind: "push",
          dir,
          repository: repositoryNamed(ref[1]),
          ...branchNamed(ref[2]!),
        });
      } else if (into !== null) {
        steps.push({
          kind: "push",
          dir,
          repository: repositoryNamed(into[1]),
          ...branchNamed(/\sbase=(\S+)/.exec(text)?.[1] ?? "$"),
        });
      } else if (file !== null && (method === "PUT" || method === "DELETE")) {
        const branch = /\sbranch=(\S+)/.exec(text)?.[1];
        steps.push(
          branch === undefined
            ? { kind: "push-all", dir, repository: repositoryNamed(file[1]) }
            : {
                kind: "push",
                dir,
                repository: repositoryNamed(file[1]),
                ...branchNamed(branch),
              },
        );
      } else if (GRAPHQL_PUSH.test(text)) {
        steps.push({ kind: "push-all", dir, repository });
      }
    }
  }
  return steps;
};

const literally = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const names = (title: string, what: string) =>
  new RegExp(`(^|[^\\w/-])${literally(what)}(?![\\w/-])`, "i").test(title);
/** Only a card that is about this one thing, so "Don't merge #12" or a list of them opens nothing. */
const isTitled = (title: string, start: string, what: string) =>
  new RegExp(`^${start}${literally(what)}(?![\\w/-])`, "i").test(title.trim()) &&
  !/\b(?:not|never)\b|n't\b/i.test(title);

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
      ? isTitled(title, "merge (?:pull request |pr )?", `#${to.merge}`)
      : isTitled(title, "push (?:.*\\s)?to ", to.push);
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

/** The command leaves open which branch it reaches, and the main one can't be ruled out. */
export const unclearPush = (project: string, branch: string): string =>
  `Not pushed: in ${project}, agents don't push to ${branch}, and this command doesn't show which branch it pushes. Name your own: git push origin <branch>.`;

export const heldPush = (project: string, branch: string, away: boolean): string =>
  `Not pushed: in ${project}, agents don't push to ${branch}. Push your own branch and open a pull request; it is reviewed from there. Only if the person wants this push anyway, put up an o8_ask titled "Push to ${branch}${away ? ` in ${project}` : ""}", and push after their yes.`;
