import { msg } from "gt-react";

import type { SettingsSearchItem } from "../components/settings/settingsSearch";

/** oper8's own settings, each found on the page where a person would look for it. */
export const O8_SETTINGS_SEARCH_ITEMS = [
  {
    id: "o8-review-loop",
    title: msg("Review loop"),
    to: "/settings/review-loop",
    targetId: "review-loop",
    searchTerms: [
      msg(
        "oper8 oper8 review pull requests reviewer rounds approve merge on its own lock main branch test",
      ),
    ],
  },
  {
    id: "o8-mail",
    title: msg("Mail"),
    to: "/settings/inbox",
    targetId: "mail",
    searchTerms: [msg("oper8 oper8 gmail mailbox inbox email what needs you drafts")],
  },
  {
    id: "o8-customer-reports",
    title: msg("Customer reports"),
    to: "/settings/inbox",
    targetId: "customer-reports",
    searchTerms: [msg("oper8 oper8 customers broken site bug report feed address secret")],
  },
  {
    id: "o8-replies",
    title: msg("Short, action-first replies"),
    to: "/settings/chat",
    targetId: "reply-style",
    searchTerms: [msg("oper8 oper8 reply style tone length how agents answer")],
  },
  {
    id: "o8-asks",
    title: msg("Only ask when it can't be undone"),
    to: "/settings/chat",
    targetId: "asks",
    searchTerms: [msg("oper8 oper8 asking permission approve cards questions keep going undo")],
  },
  {
    id: "o8-limits",
    title: msg("Agents know your limits"),
    to: "/settings/chat",
    targetId: "limits",
    searchTerms: [msg("oper8 oper8 usage plan week session reset save hold heavy jobs")],
  },
  {
    id: "o8-draw-and-talk",
    title: msg("Draw and talk"),
    to: "/settings/voice",
    targetId: "draw-and-talk",
    searchTerms: [msg("oper8 oper8 draw on the screen microphone shortcut pictures")],
    desktopOnly: true,
    macOnly: true,
  },
  {
    id: "o8-skill-offers",
    title: msg("Offer to save repeated requests"),
    to: "/settings/tools",
    targetId: "skill-offers",
    searchTerms: [msg("oper8 oper8 skills same job again save")],
  },
  {
    id: "o8-outside-apps",
    title: msg("Connected apps can see"),
    to: "/settings/access",
    targetId: "outside-apps",
    searchTerms: ["oper8 oper8 mcp", msg("outside apps bots projects limit private chats hide")],
  },
  {
    id: "o8-computer-use",
    title: msg("Computer use"),
    to: "/settings/tools",
    targetId: "computer-use",
    searchTerms: ["oper8 oper8", msg("desktop apps mac control click screen chrome profile")],
  },
] as const satisfies ReadonlyArray<SettingsSearchItem>;
