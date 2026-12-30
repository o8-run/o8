import { fileBasename } from "@oper8/shared/path";
import { resolveTerminalSessionLabel } from "@oper8/shared/terminalLabelsCopy";
import { useGT, useMessages } from "gt-react";
import {
  BotIcon,
  CircleDotIcon,
  FileDiffIcon,
  FilesIcon,
  Globe2Icon,
  type LucideIcon,
  MapIcon,
  NotebookPenIcon,
  SquareTerminalIcon,
} from "lucide-react";

import { previewNavStatus, readThreadPreviewState } from "../../previewStateStore";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { knownTerminalSessionsAtom } from "../../state/terminalSessions";
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import type { Card, CardTool } from "./canvasCards";

type CardKind = CardTool["kind"];

export const CARD_ICONS: Readonly<Record<CardKind, LucideIcon>> = {
  web: Globe2Icon,
  terminal: SquareTerminalIcon,
  files: FilesIcon,
  changes: FileDiffIcon,
  notes: NotebookPenIcon,
  subagents: BotIcon,
  map: MapIcon,
  "pull-request": PullRequestGlyph.pullRequest,
  issue: CircleDotIcon,
};

export function useCardNames(): Readonly<Record<CardKind, string>> {
  const gt = useGT();
  return {
    web: gt`Web page`,
    terminal: gt`Terminal`,
    files: gt`Files`,
    changes: gt`Changes`,
    notes: gt`Notes`,
    subagents: gt`Subagents`,
    map: gt`Code map`,
    "pull-request": gt`Pull request`,
    issue: gt`Issue`,
  };
}

/** The name a card shows and what more there is to say of it, as they are now. */
export function useNameCard() {
  const names = useCardNames();
  const messages = useMessages();
  return ({ tool, ...ref }: Card): readonly [title: string, detail: string] => {
    const kind = names[tool.kind];
    switch (tool.kind) {
      case "web": {
        const { sessions, desktopByTabId } = readThreadPreviewState(ref);
        const page = previewNavStatus(
          sessions[tool.tabId] ?? null,
          desktopByTabId[tool.tabId] ?? null,
        );
        const url = page._tag === "Idle" ? (tool.url ?? "") : page.url;
        const title = page._tag === "Idle" ? "" : page.title.trim();
        return [title || url || kind, url];
      }
      case "terminal": {
        const sessions = appAtomRegistry.get(
          knownTerminalSessionsAtom(ref.environmentId, ref.threadId),
        );
        const summary = sessions?.find(({ target }) => target.terminalId === tool.terminalId)?.state
          .summary;
        return [resolveTerminalSessionLabel(tool.terminalId, summary, messages), kind];
      }
      case "files":
        return tool.path === null ? [kind, ""] : [fileBasename(tool.path), tool.path];
      case "map":
        return [kind, tool.path];
      case "pull-request":
        return [`${kind} #${tool.number}`, tool.repository];
      case "issue":
        return [`${kind} ${tool.key}`, tool.scope];
      default:
        return [kind, ""];
    }
  };
}
