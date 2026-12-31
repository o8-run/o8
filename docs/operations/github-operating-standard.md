# GitHub operating standard

How work moves through this repository. It applies to maintainers and to the agents they run, and it is what a contributor can expect from us.

## Findings become issues

Anything that fails, surprises, or stalls becomes an issue when it is found, not at the end of the session. The title names the mechanic in one line. The body has three sections in order: **Mechanic** (what happens, and where in the code if known), **Expected**, and **Acceptance** (a checkbox list a reviewer can verify). `claimed` means someone has taken it, and it expires after seven days with no linked pull request. A request for a new feature belongs in [oper8](https://github.com/o8-run/oper8).

Issue text describes mechanics, never sources. No names of people or other products, no logs pasted without a scan for paths, tokens, or machine names. Issue bodies are never edited to remove something after the fact, because the edit history is public.

One exception to the no-names rule: when an outside contributor's pull request ships, the release notes and the public changelog thank them by GitHub handle. The release script adds this from the pull request author (#3459). Maintainers and bots are not credited.

## Tracking issues own progress

[ROADMAP.md](../../ROADMAP.md) says what this repository still takes. It has no planned work, so it links no tracking issues. When several fixes belong together, one issue labeled `tracking` lists them, with a "Done means" line and a `## Checklist` of child issues. A box is checked only when the child is closed and its fix is in a shipped release. `node scripts/roadmap-status.mjs --check` fails when a checked child is still open or the roadmap's Now section links a closed issue, and CI runs it on every push to main.

## One pull request per issue

A pull request fixes one issue, from a branch cut from `main`. Its body has the mechanic, what changed, how it was verified with test file names, and `Fixes #n`.

Verification means a test that drives the real entry point: the route handler, the CLI command, the merge path, or persisted state, not the helper in isolation. The test is written first and fails, then the fix makes it pass, and both tails appear in the pull request. `npm run typecheck:fast` and `npm test` run before push. See CLAUDE.md, "Real-path tests", for why. Use `npm run typecheck:tsc` for the slower TypeScript 5.8.2 cross-check.

Documentation uses plain punctuation and states what ships. A claim the roadmap contradicts does not go in.

## Merge discipline

Someone who did not write the change reads the whole diff before it merges. Workers never merge their own work. Merges happen on green checks, squashed, with the branch deleted. Shipping a release is a separate, human decision.

## Other people's repositories

When we contribute elsewhere, we follow that project's contributing guide, pull request template, and proof rules as written, say plainly what we could not do, and never merge on their side.

## Closing the loop

Every session that touches issues or pull requests ends with the open tracking issues matching reality. Every session starts by answering any issue or pull request whose last comment came from outside the maintainers.
