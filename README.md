<p align="center">
  <img src="./assets/o8/o8-repo-icon.svg" width="80" height="80" alt="oper8" />
</p>

<h1 align="center">oper8</h1>

<p align="center">A desktop app where your coding agents review each other's pull requests and merge what passes.</p>

<p align="center">
  <img src="./assets/o8/what-needs-you.jpg" width="640" alt="The What needs you page: a change that passed review, with a before and after picture and a Merge button" />
</p>

oper8 drives the agents you already have on your computer: Claude Code, Codex, OpenCode, Grok Build, Antigravity, Kiro, Pi, Muse Code, fx, GitHub Copilot and any [ACP](./docs/user/providers-acp.md) agent. You sign in to them yourself, and oper8 resells nothing.

## What's in it

- **Review loop.** When an agent opens a pull request, a different model reviews it and the first one fixes what it finds. You approve the merge, or let the project merge on its own.
- **What needs you.** One page with every change, question and approval that waits for you. A web change comes with before and after pictures.
- **Start page.** What finished while you were away, and what comes next.
- **Bots.** An agent with its own page and memory that works on a schedule and reports back.
- **Your plan's limits.** Agents see how much is left. When it runs low they hold heavy jobs until it resets, and each job shows what it used.
- **Threads.** One conversation per task, each in its own worktree if you want it. You can change agent or model in the middle of a thread.
- **Canvas.** Put chats, terminals, browsers and files on one open surface, or tile them. Drag a thread to an edge to split the window.
- **On your phone.** Start work, answer questions and merge from an iPhone. It talks straight to your own computer.
- **Read aloud and voice input.** Hear a reply, or speak instead of typing.
- **Your own machine.** Threads, settings and history stay in `~/.oper8`. oper8 collects no usage data. [PRIVACY.md](./PRIVACY.md) lists everything it contacts.

## Download for Mac

Get the newest `.dmg` from [Releases](https://github.com/o8-run/oper8/releases/latest): `oper8-apple-chip.dmg` for a Mac with an Apple chip, `oper8-intel.dmg` for an Intel one. It is signed, approved by Apple, and updates itself.

Then sign in to at least one agent under **Settings → Providers**. For your phone, choose **Set up** next to **Your phone** under **Settings → Sharing & access**, and scan two codes. It needs no account. [Use oper8 from your phone or another computer](./docs/user/remote-access.md) has the details.

## Run it from source

You need [Node 26.15.1](https://nodejs.org), [pnpm 12](https://pnpm.io) and [Rust](https://rustup.rs).

```bash
git clone https://github.com/o8-run/oper8
cd oper8
pnpm install
pnpm dev:desktop
```

The [install guide](./docs/user/install.md) covers the Windows tools, the web version and making your own installer.

## Platforms

oper8 is used every day on a Mac. The Windows and Linux code and build scripts are in this repository, but there is no download for them, and we have not tested oper8's own builds there yet. [CONTRIBUTING.md](./CONTRIBUTING.md) says how to help.

## The other o8 apps

[o8 Classic and o8 Next](https://github.com/o8-run/o8) are separate apps in their own repository. oper8 can be installed beside them and does not touch their data.

## License and credit

[MIT](./LICENSE). oper8 is made by the people behind [o8](https://github.com/o8-run/o8). It is built on the MIT-licensed source of [T3 Code](https://github.com/pingdotgg/t3code); oper8 is an unofficial project, and T3 Code's authors have no part in it and do not endorse it. The licenses of the other open source parts are in [third-party-licenses](./third-party-licenses).
