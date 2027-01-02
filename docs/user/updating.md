# Update oper8

## The Mac app

oper8 looks for a newer release by itself. When there is one, choose **Update** at the bottom of the sidebar. It downloads the release, asks you to restart, and opens again with your chats and projects in place.

Work that was running when oper8 closed carries on after the restart. You can turn that off under **Settings → Maintenance → Continue threads after restarts**.

If an update fails, get the newest `.dmg` from [Releases](https://github.com/o8-run/oper8/releases/latest) and drag it over the old app. Your data is in `~/.oper8` and stays where it is.

## From source

Quit oper8, then:

```bash
git pull
pnpm install
pnpm dev:desktop
```

## Your agents

Claude Code, Codex and the others have their own releases. **Update** in the sidebar also covers the ones oper8 can update, and **Settings → Providers** shows each one.

## Update refused: old service launcher

A server that runs as a background service can refuse an update because the small program that starts it is too old. On that computer, run `oper8 service install` again with the new version, which replaces it.
