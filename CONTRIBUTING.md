# Contributing

I maintain o8 by myself, with a lot of coding agents doing the typing. So this is the honest version of how to get something merged here.

Small, focused changes get reviewed. A big patch nobody asked for usually sits, because I can't review it well enough to trust it.

## How fast this moves

Slowly now. New work happens in [oper8](https://github.com/o8-run/oper8), and this repository gets bug fixes, security fixes and dependency updates. An agent or a person who didn't write the change reviews it, and approved work lands through a merge queue.

What that means if you want to help:

- **Keep it small.** One concern per pull request.
- **Update from `main` before you ask for review.**
- **A red check means it isn't ready,** even when the failure looks like it has nothing to do with you. Check if it fails on `main` too. If it does, say so and link the run.
- **Merged doesn't mean released.** A change is on `main` first and reaches the apps with the next release.

## What I'll take

- Bug fixes with a clear way to reproduce the bug.
- Dependency updates.
- Security fixes. Report the problem privately first, as [`SECURITY.md`](./SECURITY.md) describes.

[`ROADMAP.md`](./ROADMAP.md) says the same for the whole repository.

## What I won't take

- New features, and that includes adapters for coding tools o8 doesn't support yet. New features go into [oper8](https://github.com/o8-run/oper8).
- Large refactors.
- Style-only churn, or rewrites that don't change behavior.

Open an issue before you start anything non-trivial. An issue isn't a promise that I'll merge the pull request, but it keeps both of us from spending time on something that doesn't fit.

How issues, pull requests and merges run here is written down in [docs/operations/github-operating-standard.md](./docs/operations/github-operating-standard.md).

## Claiming work

The [open issues](https://github.com/o8-run/o8/issues) are the whole list, and it is short. A new bug report helps too:

- **Platform bugs.** macOS opens the native app in [`native/o8-next/`](./native/o8-next/). Linux and Windows still open the web window. A bug you can reproduce on a platform I don't run every day is worth a lot to me.
- **Command-line and MCP bugs.** If a command's help is wrong, or a tool hands an agent an error it can't act on, file it with the exact command and output.

Security-sensitive areas (worker sandboxing, credentials, authentication, network binding) belong to the security maintainers. If you find a problem there, report it through [`SECURITY.md`](./SECURITY.md) and don't open a pull request for it.

To take an open issue, comment "claiming" on it. A maintainer adds the `claimed` label. The claim expires seven days after your comment if no pull request links to the issue, so nothing sits reserved by someone who moved on. Reclaiming it later is fine.

Branch from `main` in your fork, one branch per issue. Your pull request needs an "Evidence" section with the commit you tested and the exact commands you ran, with their results. Someone other than the author verifies the change, and a maintainer merges it. Pull requests with the `needs-review` label are the ones waiting on that independent review.

## Pull requests

One concern per pull request. Tell me the problem, why the change belongs in o8, and how you checked it. For anything visible, include before and after images. If there's a test or gate you couldn't run, say that too.

Pull requests from forks wait for a maintainer to approve them before CI reports show up. After approval, the review bot writes its report to the workflow run summary and doesn't comment on the pull request, because fork workflow tokens are read-only.

Before you submit code, run:

```bash
npm run typecheck:fast          # must be clean
# Falls back to tsc 5.8 on Intel Macs and Windows.
# Slower TypeScript 5.8.2 cross-check: npm run typecheck:tsc
npm test                  # judge by the final summary, not by stderr
npm run lint              # must report zero warnings
```

Rust changes also need the matching Cargo check or test: from `native/o8-next/` for the native app, or from `src-tauri/` for the installer and host. Documentation-only changes check their links and whatever checks apply to that documentation.

### Test lanes

`npm test` is the hermetic unit gate. It is not the full suite. Its [unit configuration](./config/vitest/vitest.unit.config.ts) leaves out the resource-owning tests listed in [`tests/test-classification.json`](./tests/test-classification.json). Use the same configuration for one focused unit test:

```bash
npm test
npx vitest run --config config/vitest/vitest.unit.config.ts src/lib/agents/codename.test.ts
```

Tests that own real processes, Git repositories, network listeners or native resources live in the integration lane. `npm run test:integration -- <file>` picks the matching resource-owning test files and runs them one at a time with the [integration configuration](./config/vitest/vitest.integration.config.ts). For example:

```bash
npm run test:integration -- tests/test-classification.test.ts
```

A filter that matches no resource-owning test fails. It does not quietly fall back to the unit lane. With no file filter, `npm run test:integration` runs the whole integration lane, and `npm run test:all` runs both gates.

When you add or change tests, use the classifier. Don't edit the manifest by hand. It works out resource ownership from [path and source markers](./scripts/lib/test-classification.mjs), and tests without those markers stay in the unit lane. Regenerate the manifest when the markers change, read its diff, and check it before you submit:

```bash
npm run test:classify
npm run test:classification:check
```

The check fails when the manifest doesn't match the current test sources. Leave the classification rules and the integration failure baselines alone. Don't weaken them to get a test to pass.

Three things about these gates that will cost you time if nobody tells you:

- **The suite prints scary output on purpose.** Negative-path tests write things like `LOCKOUT BREACH`, authorization failures and timeouts to stderr while they pass. The Vitest summary and the exit code are the verdict.
- **Repo-wide lint is a gate.** `npm run lint` fails on any warning. If a rule flags a pattern that is intentional, disable that one line and state the reason after `--`.
- **Integration tests can touch shared app state.** Some reach global paths outside `CORTEX_IDE_DATA_DIR`. Use isolated test state and quit the installed desktop app before you run them. This applies to the integration lane (and its part of `npm run test:all`), not to the default `npm test`.

Use one of the commit prefixes we already use: `feat:`, `fix:`, `chore:`, `docs:`, `perf:` or `refactor:`. Files have an 800-line ceiling unless an existing waiver covers them. New TSX styling uses inline style objects, not new CSS classes.

Anything that crosses a process boundary, writes to storage, changes authorization or changes tool arguments has to be tested through the real production entry point. A unit test on a helper doesn't prove a caller can reach the behavior. [`CLAUDE.md`](./CLAUDE.md) and [`AGENTS.md`](./AGENTS.md) are the full contracts for architecture, reachability testing, verification and repository rules.

## AI-assisted contributions

AI-assisted pull requests are welcome. Most of this repository is written that way. But you're the one submitting it, so you need to understand the whole diff, check it for scope and security, and run the verification you say you ran. I close pull requests that are unreviewed agent output, that come with an explanation that doesn't match the code, or that the author can't explain.

## What to expect from review

I'm one person, so review can take time. Opening a pull request doesn't start a clock and doesn't guarantee a merge. A focused fix with a reproduction and complete verification gets looked at before anything broad or speculative.

When your pull request ships, the release notes and the public changelog thank you by your GitHub handle.

## Repository layout

- [`.agents/`](./.agents/): repository-local agent skills.
- [`.claude/`](./.claude/): Claude runtime settings, agents, hooks, and workflows.
- [`.codex/`](./.codex/): Codex runtime settings and agent profiles.
- [`.github/`](./.github/): CI workflows and GitHub contribution templates.
- [`assets/`](./assets/): README and product media.
- [`brand/`](./brand/): logo and application icon sources.
- [`cli/`](./cli/): the `o8` command-line client.
- [`config/`](./config/): checked-in tool configuration and release examples.
- [`dist/`](./dist/): compiled hook scripts consumed by agent runtimes.
- [`docs/`](./docs/): user guides, design references, internals, and operations runbooks.
- [`drizzle/`](./drizzle/): database migration assets.
- [`examples/`](./examples/): example directives and configuration patterns.
- [`licenses/`](./licenses/): third-party license texts.
- [`native/`](./native/): the native macOS app (`native/o8-next/`, Rust and GPUI).
- [`patches/`](./patches/): package-manager patches applied during install.
- [`protocol/`](./protocol/): realtime protocol contracts and generated bindings.
- [`public/`](./public/): static assets served by Next.js.
- [`scripts/`](./scripts/): development, verification, build, and release tooling.
- [`src/`](./src/): the Next.js application and shared TypeScript domain logic.
- [`src-tauri/`](./src-tauri/): the Tauri shell and native Rust code.
- [`tauri-plugin-mcp/`](./tauri-plugin-mcp/): the bundled Tauri MCP plugin.
- [`tests/`](./tests/): cross-cutting Vitest suites, fixtures, and Playwright specs.
