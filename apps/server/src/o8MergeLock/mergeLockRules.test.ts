import type { O8AskAction } from "@oper8/contracts/o8Ask";
import { describe, expect, it } from "vite-plus/test";

import { type GitStep, gitStepsOf, saidYes } from "./mergeLockRules.ts";

const told = (step: GitStep) =>
  step.kind === "merge"
    ? `merge ${step.repository ?? "here"} #${step.number ?? "?"} in ${step.dir}`
    : step.kind === "push"
      ? `push ${step.branch ?? "current"} in ${step.dir}`
      : `push everything in ${step.dir}`;
const steps = (command: string) => gitStepsOf(command, "/w").map(told);

describe("what a shell command puts on a remote branch", () => {
  it.each([
    ["git push origin main", ["push main in /w"]],
    ["git push", ["push current in /w"]],
    ["git push -u origin HEAD", ["push current in /w"]],
    ["git push origin HEAD:main --force-with-lease", ["push main in /w"]],
    ["git push origin +refs/heads/x:refs/heads/main 2>&1 | tail -3", ["push main in /w"]],
    ["git checkout main && git merge x && git push", ["push main in /w"]],
    ["cd app; git -C ../site push -o ci.skip origin main", ["push main in /w/app/../site"]],
    ["git push --mirror backup", ["push everything in /w"]],
    ["GIT_SSH_COMMAND='ssh -q' git push origin fix/a", ["push fix/a in /w"]],
    ["perl -e 'alarm 50; exec @ARGV' git push origin main", ["push main in /w"]],
    [`bash -lc "cd /r && git push origin main"`, ["push main in /r"]],
    ["gh pr merge 12 --squash --delete-branch", ["merge here #12 in /w"]],
    ["gh pr merge --auto", ["merge here #? in /w"]],
    ["gh pr merge https://github.com/a/b/pull/7 --admin", ["merge a/b #7 in /w"]],
    ["gh pr merge 7 -R a/b", ["merge a/b #7 in /w"]],
    ["gh api -X PUT repos/a/b/pulls/9/merge -f merge_method=squash", ["merge a/b #9 in /w"]],
    ["gh api -X PATCH repos/a/b/git/refs/heads/main -f sha=abc", ["push main in /w"]],
    ["glab mr merge 3", ["merge here #3 in /w"]],
  ])("sees %s", (command, expected) => {
    expect(steps(command)).toEqual(expected);
  });

  it.each([
    "git push --dry-run origin main",
    "git merge main",
    "git stash push -m main",
    "gh pr view 12 --json mergeable",
    "gh api repos/a/b/pulls/9/merge",
    `git commit -m "gh pr merge 12; git push origin main"`,
    "echo 'git push origin main'",
    "cat > notes.md <<'E'\ngit push origin main\nE\nls",
    "rg 'gh pr merge' # git push origin main",
  ])("leaves %s alone", (command) => {
    expect(steps(command)).toEqual([]);
  });
});

describe("a yes on a card", () => {
  const ask = (title: string, status: "allowed" | "waiting" | "done" = "allowed") => [
    { threadId: "t" as never, status, action: { title } as O8AskAction },
  ];

  it("opens the one merge it names, in the chat that asked", () => {
    expect(saidYes(ask("Merge #12 into main"), "t", { merge: 12 })).toBe(true);
    expect(saidYes(ask("Merge #12 into main"), "t", { merge: 1 })).toBe(false);
    expect(saidYes(ask("Merge #12 into main"), "other", { merge: 12 })).toBe(false);
    expect(saidYes(ask("Merge #12", "waiting"), "t", { merge: 12 })).toBe(false);
    expect(saidYes(ask("Merge #12", "done"), "t", { merge: 12 })).toBe(false);
    expect(saidYes(ask("Close #12"), "t", { merge: 12 })).toBe(false);
    const alone = ask("Merge #12").map((one) => ({ ...one, withoutCard: true }));
    expect(saidYes(alone, "t", { merge: 12 })).toBe(false);
  });

  it("opens the push to the branch it names", () => {
    expect(saidYes(ask("Push to main"), "t", { push: "main" })).toBe(true);
    expect(saidYes(ask("Push fix/main-menu"), "t", { push: "main" })).toBe(false);
    expect(saidYes(ask("Merge #12 into main"), "t", { push: "main" })).toBe(false);
  });
});
