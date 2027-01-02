import { parseScopedThreadKey, scopedThreadKey } from "@oper8/client-runtime/environment";
import type { ScopedThreadRef } from "@oper8/contracts/environment";
import { useGT } from "gt-react";
import { FilmIcon, MessageSquareIcon, ScanSearchIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { readThreadShell } from "../../state/entities";
import { SymonMark } from "../o8/O8Wordmark";
import { REVIEWS_PANE, SYMON_PANE, cardOf } from "./canvasCards";
import { isMediaPane, mediaItem } from "./canvasMedia";
import { CARD_ICONS, useNameCard } from "./cardNames";
import { goToCard } from "./freeCanvasActions";
import { itemsOf } from "./mediaStacks";
import { MAIN_PANE, listPanes } from "./splitLayout";
import { useSplitLayoutStore } from "./splitLayoutStore";
import { bringToTop } from "./stackActions";

interface FoundCard {
  readonly id: string;
  readonly title: string;
  /** What it is, its address or folder, and the chat it was opened from when that is not the main one. */
  readonly detail: string;
  readonly icon: ReactNode;
  readonly go: () => void;
}

const ICON = "size-4 text-muted-foreground";
const threadTitle = (ref: ScopedThreadRef | null) =>
  (ref && readThreadShell(ref)?.title.trim()) || "";
const joined = (parts: ReadonlyArray<string>) => parts.filter(Boolean).join(" · ");

/**
 * What is on the canvas under the names its cards show, for the command palette. The names are those
 * of the moment it opened. Without `mainRef` the main chat is a new one.
 */
export function useCardFinder(
  mainRef: ScopedThreadRef | null,
  onCanvas: boolean,
): ReadonlyArray<FoundCard> {
  const gt = useGT();

  const nameCard = useNameCard();

  const findMedia = (id: string): ReadonlyArray<FoundCard> =>
    itemsOf(id).flatMap((item) => {
      const media = mediaItem(item);
      if (!media) return [];
      const video = media.kind === "video";
      return {
        id: item,
        go: () => {
          bringToTop(id, item);
          goToCard(id);
        },
        title: media.name || gt`Photo or video`,
        detail: video ? gt`Video` : gt`Photo`,
        icon: video ? (
          <FilmIcon className={ICON} />
        ) : (
          <img src={media.src} alt="" className="size-4 rounded-xs object-cover" />
        ),
      };
    });

  const find = (id: string): Omit<FoundCard, "id" | "go"> => {
    if (id === SYMON_PANE)
      return { title: gt`Symon`, detail: "", icon: <SymonMark className={ICON} /> };
    if (id === REVIEWS_PANE)
      return { title: gt`Reviews`, detail: "", icon: <ScanSearchIcon className={ICON} /> };
    const card = cardOf(id);
    if (card) {
      const Icon = CARD_ICONS[card.tool.kind];
      const [title, detail] = nameCard(card);
      const ofMain = mainRef !== null && scopedThreadKey(card) === scopedThreadKey(mainRef);
      return {
        title,
        detail: joined([detail, ofMain ? "" : threadTitle(card)]),
        icon: <Icon className={ICON} />,
      };
    }
    const ref = id === MAIN_PANE ? mainRef : parseScopedThreadKey(id);
    return {
      title: threadTitle(ref) || (ref ? gt`Thread` : gt`New chat`),
      detail: id === MAIN_PANE ? gt`Main chat` : gt`Thread`,
      icon: <MessageSquareIcon className={ICON} />,
    };
  };

  const [cards] = useState(() =>
    onCanvas
      ? listPanes(useSplitLayoutStore.getState().root).flatMap((id) => {
          if (isMediaPane(id)) return findMedia(id);
          return { id, ...find(id), go: () => goToCard(id) };
        })
      : [],
  );
  return cards.length > 1 ? cards : [];
}
