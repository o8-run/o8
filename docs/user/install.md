# Install oper8

## Download for Mac

1. Open [Releases](https://github.com/o8-run/oper8/releases/latest) and get the `.dmg`: `oper8-apple-chip.dmg` for a Mac with an Apple chip, `oper8-intel.dmg` for an Intel one. **Apple menu → About This Mac** says which you have.
2. Open it and drag oper8 to Applications.

Then sign in to an agent, as under [Providers](#providers) below. There is no download for Windows or Linux yet. The rest of this page builds oper8 from source.

## What you need to build it

- [Node 26.15.1](https://nodejs.org)
- [pnpm 12](https://pnpm.io)
- [Rust](https://rustup.rs), for the small native programs

Check with `pnpm --version` first. An older pnpm cannot switch itself to version 12 and stops with `Failed to switch pnpm`. To update it, run `npm install -g pnpm@12`.

On a Mac, also install the Xcode command line tools with `xcode-select --install`.

On Windows, also install Python 3 and the Visual Studio Build Tools with **Desktop development with C++**, the Windows SDK and the Spectre-mitigated libraries. Turn on long paths in Git before you clone: `git config --global core.longpaths true`.

On Linux, install your distribution's C and C++ build tools and Python 3.

## Run it

```bash
pnpm install
pnpm dev:desktop
```

`pnpm dev` starts the server and the web page without the desktop window.

## Make an installer

```bash
pnpm dist:desktop:dmg     # Mac
pnpm dist:desktop:win     # Windows
pnpm dist:desktop:linux   # Linux AppImage
```

The file lands in `release/`. It is not signed, so the system will warn you when you open it.

## Providers

Install and sign in to at least one agent, then open **Settings → Providers**. Each agent has its own page:

- [Claude Code](./providers-claude.md)
- [Codex](./providers-codex.md)
- [GitHub Copilot](./providers-copilot.md)
- [Google Antigravity](./providers-antigravity.md)
- [Grok Build](./providers-grok.md)
- [OpenCode](./providers-opencode.md)
- [Kiro](./providers-kiro.md)
- [Pi](./providers-pi.md)
- [Muse Code](./providers-muse.md)
- [fx](./providers-fx.md)
- [Any ACP agent](./providers-acp.md)
