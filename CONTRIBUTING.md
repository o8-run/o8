# Contributing

Bug fixes, platform work and small improvements are welcome. For anything larger, open an issue first so nobody spends a week on something that won't fit.

## What helps most

- **Windows and Linux.** Build it, run it on a real machine, and fix what breaks.
- **Bugs with steps to repeat them.**
- **Speed**, with a number before and after.

## Set up

Follow the [install guide](./docs/user/install.md), then:

```bash
pnpm dev:desktop     # the app
pnpm dev             # the server and the web page
```

A development run keeps its data in `~/.oper8/dev`, or in `.oper8` inside a Git worktree, away from an installed oper8.

## Before you open a pull request

```bash
node_modules/.bin/vp run check <files you changed>
node_modules/.bin/vp test run <test files>
```

If you changed words people read, run `node_modules/.bin/vp run i18n:generate` in that app and translate the new lines.

Keep a pull request to one change. Say what was wrong, what you did, and how you checked it. Add a before and after picture for anything visible.

We may push small fixes to your branch to get it merged. Your name stays on the commit.

[AGENTS.md](./AGENTS.md) has the layout of the code and the house rules, for people and for agents. Report security problems privately, as [SECURITY.md](./SECURITY.md) describes.
