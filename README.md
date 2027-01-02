<p align="center">
  <img src="./assets/o8/o8-repo-icon.svg" width="80" height="80" alt="oper8" />
</p>

<h1 align="center">oper8</h1>

<p align="center">A desktop app where your coding agents review each other's pull requests and merge what passes.</p>

https://github.com/user-attachments/assets/14ceb10c-9a00-472f-be42-bbf9a2bd7326

oper8 drives the agents you already have on your computer: Claude Code, Codex, OpenCode, Grok Build, Antigravity, Kiro, Pi, Muse Code, fx, GitHub Copilot and any [ACP](./docs/user/providers-acp.md) agent. You sign in to them yourself, and oper8 resells nothing.

## What it does

### Agents review each other

When an agent opens a pull request, a different model reviews it and the first one fixes what it finds. You approve the merge, or let the project merge on its own.

<img src="./assets/o8/review-loop.jpg" alt="A thread beside its pull request: the reviewer found a problem, the agent fixed it, and the change is ready to merge" />

### See the change before you merge

A web change comes with before and after pictures, what the reviewer found, and what nobody checked. Hold the button to merge, or send it back.

<img src="./assets/o8/what-needs-you.jpg" alt="A change that passed review, with a before and an after picture, a Hold to merge button and a Send back button" />

### One page with everything that waits for you

Open oper8 and see which changes, questions and approvals need you, and what finished while you were away.

<img src="./assets/o8/start-page.jpg" alt="The start page: five things need you, the first is an approval with who sees it, whether it can be undone and what was not checked" />

### Bots

An agent with its own page and memory. It works on a schedule and reports back. [How bots work](./docs/user/bots.md)

<img src="./assets/o8/bot.jpg" alt="A bot called Finder with its latest answer, its schedule and what it remembers" />

### Canvas

Put chats, terminals, browsers and files on one open surface, or tile them. Drag a thread to an edge to split the window. [More about the canvas](./docs/user/canvas.md)

<img src="./assets/o8/canvas.jpg" alt="The canvas with a chat, a dashboard the agent made and the list of reviews side by side" />

### On your phone

Start work, answer questions and merge from an iPhone. It talks straight to your own computer. [Set up your phone](./docs/user/remote-access.md)

<img src="./assets/o8/phones.jpg" alt="Three iPhone screens: an approval, a change with before and after pictures, and a bot" />

### Also in it

- **Your plan's limits.** Agents see how much is left. When it runs low they hold heavy jobs until it resets, and each job shows what it used.
- **Threads.** One conversation per task, each in its own worktree if you want it. You can change agent or model in the middle of a thread.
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

This repository held o8 Classic and o8 Next until January 2, 2027. Their code is on the [`classic`](https://github.com/o8-run/oper8/tree/classic) branch and still gets bug and security fixes. Releases numbered 0.1 are theirs, and the Mac download is at [o8.run/classic](https://o8.run/classic).

They are separate apps. oper8 can be installed beside them and does not touch their data.

## License and credit

[MIT](./LICENSE). oper8 is made by the people behind [o8](https://github.com/o8-run/oper8/tree/classic). It is built on the MIT-licensed source of [T3 Code](https://github.com/pingdotgg/t3code); oper8 is an unofficial project, and T3 Code's authors have no part in it and do not endorse it. The licenses of the other open source parts are in [third-party-licenses](./third-party-licenses).
