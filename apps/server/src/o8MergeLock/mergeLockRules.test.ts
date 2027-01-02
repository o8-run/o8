import type { O8AskAction } from "@oper8/contracts/o8Ask";
import { describe, expect, it } from "vite-plus/test";

import { type GitStep, gitStepsOf, yesFor } from "./mergeLockRules.ts";

const told = (step: GitStep) =>
  step.kind === "merge"
    ? `merge ${step.repository ?? "here"} #${step.number ?? "?"} in ${step.dir}`
    : step.kind === "push"
      ? `push ${step.unclear === true ? "something" : (step.branch ?? "current")}${step.unsure === true ? " (or not)" : ""} in ${step.dir}`
      : `push everything in ${step.dir}`;
const steps = (command: string) => gitStepsOf(command, "/w").map(told);

describe("what a shell command puts on a remote branch", () => {
  it.each([
    ["git push origin main", ["push main in /w"]],
    ["git push", ["push current in /w"]],
    ["git push -u origin HEAD", ["push current in /w"]],
    ["git push origin HEAD:main --force-with-lease", ["push main in /w"]],
    ["git push origin +refs/heads/x:refs/heads/main 2>&1 | tail -3", ["push main in /w"]],
    ["git checkout main && git merge x && git push", ["push main (or not) in /w"]],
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
    ["if npm test; then git push origin main; fi", ["push main in /w"]],
    ["until ! git push; do sleep 1; done", ["push current in /w"]],
    ["for x in 1; do GIT_TRACE=1 git push origin main; done", ["push main in /w"]],
    ["gh api -XPUT repos/a/b/pulls/9/merge", ["merge a/b #9 in /w"]],
    ["gh api repos/a/b/merges -f base=main -f head=fix", ["push main in /w"]],
    ["cd ~/shop && git push", ["push current in ~/shop"]],
    ['cd "$HOME/shop" && git push', ["push current in ~/shop"]],
    ["git checkout src/a.ts && git push", ["push src/a.ts (or not) in /w"]],
    ["git checkout -b fix && git push", ["push fix in /w"]],
    ["gh api -X PUT repos/a/b/contents/x.md -f content=eA==", ["push everything in /w"]],
    ["gh api -X PUT repos/a/b/contents/x.md -f branch=fix -f content=eA==", ["push fix in /w"]],
    ["gh api graphql -f query='mutation { createCommitOnBranch }'", ["push everything in /w"]],
    ["B=main; git push origin HEAD:$B", ["push something in /w"]],
    ['git push origin "HEAD:${B}"', ["push something in /w"]],
    ["git push origin HEAD:${B}", ["push something in /w"]],
    ["git push origin HEAD:$(echo main)", ["push something in /w"]],
    ["git push origin HEAD:`echo main`", ["push something in /w"]],
    ["git push origin 'refs/heads/*:refs/heads/*'", ["push something in /w"]],
    ["git push $TO", ["push something in /w"]],
    ["git checkout $B && git push", ["push something in /w"]],
    ["git push origin HEAD:heads/main", ["push main in /w"]],
    ["git push origin $(git branch --show-current)", ["push current in /w"]],
    ['git push -u origin "$(git rev-parse --abbrev-ref HEAD)"', ["push current in /w"]],
    ["git push origin 'refs/tags/*'", ["push refs/tags/* in /w"]],
    ["{ git push origin main; }", ["push main in /w"]],
    ["gh api -X PUT repos/{owner}/{repo}/contents/x.md -f branch=$B", ["push something in /w"]],
    ["gh api -X PATCH 'repos/{owner}/{repo}/git/refs/heads/main'", ["push main in /w"]],
    ["gh api -X PATCH repos/a/b/git/refs/heads/$B -f sha=abc", ["push something in /w"]],
    ["gh api repos/a/b/merges --input body.json", ["push something in /w"]],
    ["gh api -X PUT repos/$R/pulls/$N/merge", ["merge here #? in /w"]],
    ["gh pr merge $N -R $R --squash", ["merge here #? in /w"]],
  ])("sees %s", (command, expected) => {
    expect(steps(command)).toEqual(expected);
  });

  it.each([
    "git push --dry-run origin main",
    "git merge main",
    "git stash push -m main",
    "gh pr view 12 --json mergeable",
    "gh api repos/a/b/pulls/9/merge",
    "gh api repos/a/b/contents/x.md",
    `git commit -m "gh pr merge 12; git push origin main"`,
    "echo 'git push origin main'",
    "cat > notes.md <<'E'\ngit push origin main\nE\nls",
    "rg 'gh pr merge' # git push origin main",
  ])("leaves %s alone", (command) => {
    expect(steps(command)).toEqual([]);
  });
});

describe("a yes on a card", () => {
  const now = Date.parse("2026-12-28T12:00:00Z");
  const ask = (title: string, status: "allowed" | "waiting" | "done" = "allowed") => [
    {
      id: "yes",
      projectId: "shop" as never,
      threadId: "t" as never,
      status,
      action: { title } as O8AskAction,
      answeredAt: "2026-12-28T11:00:00Z",
    },
  ];
  const by = { threadId: "t", project: { id: "shop", title: "Shop" }, now, used: new Map() };

  it("opens the one merge it names, in the chat that asked", () => {
    expect(yesFor(ask("Merge #12 into main"), by, { merge: 12 })).toBe("yes");
    expect(yesFor(ask("Merge #12 into main"), by, { merge: 1 })).toBeNull();
    for (const title of ["Don't merge #12", "Close #12 and merge #9", "Merge #12, not now"])
      expect(yesFor(ask(title), by, { merge: 12 })).toBeNull();
    expect(yesFor(ask("Merge #12"), { ...by, threadId: "other" }, { merge: 12 })).toBeNull();
    expect(yesFor(ask("Merge #12", "waiting"), by, { merge: 12 })).toBeNull();
    expect(yesFor(ask("Merge #12", "done"), by, { merge: 12 })).toBeNull();
    expect(yesFor(ask("Close #12"), by, { merge: 12 })).toBeNull();
    const alone = ask("Merge #12").map((one) => ({ ...one, withoutCard: true }));
    expect(yesFor(alone, by, { merge: 12 })).toBeNull();
  });

  it("opens the push to the branch it names", () => {
    expect(yesFor(ask("Push to main"), by, { push: "main" })).toBe("yes");
    expect(yesFor(ask("Push the fix to main"), by, { push: "main" })).toBe("yes");
    expect(yesFor(ask("Push a branch that main never sees"), by, { push: "main" })).toBeNull();
    expect(yesFor(ask("Push fix/main-menu"), by, { push: "main" })).toBeNull();
    expect(yesFor(ask("Merge #12 into main"), by, { push: "main" })).toBeNull();
  });

  it("is used up once, and gone a day later", () => {
    const usedAt = (at: number) => ({ ...by, used: new Map([["yes", at]]) });
    expect(yesFor(ask("Push to main"), usedAt(now - 60_000), { push: "main" })).toBe("yes");
    expect(yesFor(ask("Push to main"), usedAt(now - 11 * 60_000), { push: "main" })).toBeNull();
    const nextDay = { ...by, now: now + 24 * 60 * 60_000 };
    expect(yesFor(ask("Push to main"), nextDay, { push: "main" })).toBeNull();
  });

  it("holds in another project only when it names it", () => {
    const blog = { ...by, project: { id: "blog", title: "My Blog" } };
    expect(yesFor(ask("Merge #12"), blog, { merge: 12 })).toBeNull();
    expect(yesFor(ask("Merge #12 in My Blog"), blog, { merge: 12 })).toBe("yes");
  });
});
