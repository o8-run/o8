# oper8

oper8 is a desktop app for coding agents. A Node WebSocket server wraps the agents' own programs and serves the desktop and web clients.

## Where code lives

- `apps/server`: the WebSocket server, threads and turns, agents, checkpoints. Read [Effect services](docs/internals/02_effect-services.md) first.
- `apps/web`: the React interface. `apps/desktop` is the Electron app around it.
- `packages/contracts`: the messages between them. No heavy logic.
- `packages/client-runtime`: connection and state logic for clients.
- `packages/shared`: small runtime helpers.
- `packages/provider-*` and `packages/source-control-*`: one folder per agent or code host.
- `native/`: small Rust and Swift programs.

[The glossary](docs/internals/00_glossary.md) defines the words used in the code, and [Architecture](docs/internals/01_architecture.md) shows how the parts fit.

## House rules

- Fix the cause, and make the smallest change that does it.
- Check a change on every platform and in every place it shows: chat, Settings, command palette and keybindings.
- Keep it fast. Nothing repaints forever, long lists stay virtual, and the socket carries only what changed.
- Words people read go through the translation catalog in `src/i18n`.
- Default to no comment. Write one for a limit or a trap the code can't show.
- Add a test when it would have caught a real bug. See [Testing](docs/internals/15_testing.md).

## Working safely

- Never start a development server against `~/.oper8`. That is the installed app's data. `pnpm dev` keeps its own apart.
- Stop only processes you started, by the number you saved. Never by name.
- Don't commit keys, private paths, plans or scratch files.

## Checks

```bash
node_modules/.bin/vp run check <paths>       # format, lint and types
node_modules/.bin/vp test run <test files>
node scripts/i18n-check.ts                   # translations match the source
```
