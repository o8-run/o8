import { useAtomValue } from "@effect/atom-react";
import { parseScopedThreadKey, scopedThreadKey } from "@oper8/client-runtime/environment";
import { selectProjectGroupingSettings } from "@oper8/client-runtime/state/project-grouping";
import { effectiveSnoozed } from "@oper8/client-runtime/state/thread-settled";
import type { ScopedThreadRef } from "@oper8/contracts/environment";
import { useNavigate } from "@tanstack/react-router";
import * as Atom from "effect/reactivity/Atom";
import { useGT } from "gt-react";
import {
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useShallow } from "zustand/react/shallow";

import { contextMenuSourceOf } from "../../contextMenuSource";
import { useClientSettings } from "../../hooks/useSettings";
import { useThreadActionMenu } from "../../hooks/useThreadActionMenu";
import { cn } from "../../lib/utils";
import { o8Look, o8LookActive, subscribeO8Look } from "../../o8Look";
import { useProjects } from "../../state/entities";
import { projectIconFallbacksByKeyAtom } from "../../state/projects";
import { environmentThreadShells } from "../../state/threads";
import { textDirection } from "../../textDirection";
import { buildThreadRouteParams } from "../../threadRoutes";
import { useUiStateStore } from "../../uiStateStore";
import { ProjectFavicon } from "../ProjectFavicon";
import { resolveThreadLastVisitedAt } from "../Sidebar.logic";
import { canShareWithGuestAtom } from "../chat/guestShareAvailability";
import { listPanes } from "../o8Split/splitLayout";
import { useSplitLayoutStore } from "../o8Split/splitLayoutStore";
import { resolveSidebarThreadStatus } from "../sidebar/SidebarThreadRow";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { beginCardSwap, recordDeckVisit, takeCardSwap, useChatDeckStore } from "./chatDeckStore";

const CARDS = 5;
const CARD_PX = 24;
const FAN_STEP_PX = 30;
const FOLD_STEP_PX = 6;
const FOLDED_CARDS = 3;
const FLIGHT_MS = 320;
const FLIGHT_EASE = "cubic-bezier(0.77, 0, 0.175, 1)";

type Status = NonNullable<ReturnType<typeof resolveSidebarThreadStatus>["topStatus"]>;

/** What a card's dot says. Folded, the deck has one dot, for the first of these any card has. */
const DOTS = [
  { icons: ["approval", "input", "action", "request", "failed"], className: "bg-warning" },
  { icons: ["done", "woke"], className: "bg-success" },
  { icons: ["working", "waiting"], className: "bg-info" },
] as const satisfies ReadonlyArray<{ icons: ReadonlyArray<Status["icon"]>; className: string }>;
const dotRank = (status: Status | null) =>
  status === null
    ? -1
    : DOTS.findIndex((dot) => (dot.icons as ReadonlyArray<string>).includes(status.icon));

const openChatsAtom = Atom.family((keys: string) =>
  Atom.make((get) => {
    const now = new Date().toISOString();
    return keys.split("\n").flatMap((key) => {
      const threadRef = parseScopedThreadKey(key);
      if (threadRef === null) return [];
      const shell = get(environmentThreadShells.quietThreadShellAtom(threadRef));
      return shell === null ||
        shell.archivedAt !== null ||
        shell.settledOverride === "settled" ||
        effectiveSnoozed(shell, { now })
        ? []
        : [{ key, threadRef, shell }];
    });
  }).pipe(Atom.withLabel("web-chat-deck-open-chats")),
);

const deckWanted = () => o8LookActive() && o8Look().deck;
const NEVER_SHARED_ATOM = Atom.make(false);

const cardTransform = (index: number, open: boolean) => {
  if (open) return `translateX(${index * FAN_STEP_PX}px)`;
  const depth = Math.min(index, FOLDED_CARDS - 1);
  return `translateX(${depth * FOLD_STEP_PX}px) scale(${1 - depth * 0.1})`;
};

/**
 * The other chats the person has open, folded into a small deck after the title. Pointing at it
 * fans them out; picking one swaps it with the chat on screen, whose card lands on top.
 *
 * The card that lifts out and lands on the deck follows Mono code by Nick
 * (https://github.com/hardbeat920/monocode). No code was taken from it.
 */
export function ChatDeck(props: {
  /** The chat on screen, or null while it is a draft. */
  readonly activeRef: ScopedThreadRef | null;
  /** The icon at the start of the header, where a picked card goes and the last one comes from. */
  readonly homeRef: RefObject<HTMLElement | null>;
  readonly titleRef: RefObject<HTMLElement | null>;
}) {
  const { homeRef, titleRef } = props;
  const gt = useGT();
  const navigate = useNavigate();
  const activeKey = props.activeRef === null ? null : scopedThreadKey(props.activeRef);
  const onScreen = useSplitLayoutStore((state) => state.root);
  const visits = useChatDeckStore((state) => state.visits);
  const panes = listPanes(onScreen);
  const chats = useAtomValue(
    openChatsAtom(visits.filter((key) => key !== activeKey && !panes.includes(key)).join("\n")),
  ).slice(0, CARDS);
  const visitedHere = useUiStateStore(
    useShallow((state) => chats.map(({ key }) => state.threadLastVisitedAtById[key])),
  );
  const projects = useProjects();
  const iconFallbacks = useAtomValue(
    projectIconFallbacksByKeyAtom(useClientSettings(selectProjectGroupingSettings)),
  );
  const [open, setOpen] = useState(false);
  const [pointedAt, setPointedAt] = useState<ScopedThreadRef | null>(null);
  const canShareWithGuest = useAtomValue(
    pointedAt === null ? NEVER_SHARED_ATOM : canShareWithGuestAtom(pointedAt.environmentId),
  );
  const { openMenu } = useThreadActionMenu({
    threadRef: pointedAt,
    projectCwd: null,
    canShareWithGuest,
  });
  const wanted = useSyncExternalStore(subscribeO8Look, deckWanted, deckWanted);
  const deckRef = useRef<HTMLDivElement>(null);

  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- records the chat the route opened in the persisted deck, whichever control opened it
  useEffect(() => {
    if (activeKey !== null) recordDeckVisit(activeKey);
  }, [activeKey]);

  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- plays the swap from where the picked card was, which only the DOM knows
  useLayoutEffect(() => {
    const swap = takeCardSwap();
    const home = homeRef.current;
    if (swap === null || home === null || swap.key !== activeKey) return;
    if (home.ownerDocument.defaultView?.matchMedia("(prefers-reduced-motion: reduce)").matches)
      return;
    const at = home.getBoundingClientRect();
    const timing = { duration: FLIGHT_MS, easing: FLIGHT_EASE };
    home.animate(
      [{ transform: `translate(${swap.from.x - at.x}px, ${swap.from.y - at.y}px)` }, {}],
      timing,
    );
    titleRef.current?.animate([{ transform: "translateY(60%)", opacity: 0 }, {}], {
      ...timing,
      duration: 200,
    });
    const landing = deckRef.current?.querySelector(`[data-chat-deck-card="${swap.left}"]`);
    if (!landing) return;
    const back = at.x - landing.getBoundingClientRect().x;
    landing.animate(
      [
        { transform: `translate(${back}px, 0)` },
        { transform: `translate(${back + 13}px, -9px)`, offset: 0.42 },
        {},
      ],
      timing,
    );
  }, [activeKey, homeRef, titleRef]);

  if (!wanted || chats.length === 0) return null;

  const cards = chats.map(({ key, threadRef, shell }, index) => {
    const visitedAt = resolveThreadLastVisitedAt(shell.lastVisitedAt, visitedHere[index]);
    const status = resolveSidebarThreadStatus(shell, visitedAt, null, gt).topStatus;
    return { key, threadRef, shell, status, rank: dotRank(status) };
  });
  const foldedRank = Math.min(...cards.map((card) => (card.rank < 0 ? DOTS.length : card.rank)));
  const fanWidth = (cards.length - 1) * FAN_STEP_PX + CARD_PX;
  const foldedWidth = (Math.min(cards.length, FOLDED_CARDS) - 1) * FOLD_STEP_PX + CARD_PX;

  return (
    // The fan's room is kept while it is folded, so that opening it moves nothing.
    <div
      className={cn(
        "relative isolate hidden h-6 shrink-0 @sm/chat-header:block",
        // A chat's title ends in the room its hidden chevron keeps; a draft's doesn't.
        activeKey === null ? "ml-5" : "ml-1",
      )}
      style={{ width: fanWidth }}
    >
      <div
        ref={deckRef}
        role="group"
        aria-label={gt`Open chats`}
        className="absolute inset-y-0 left-0 [-webkit-app-region:no-drag]"
        style={{ width: open ? fanWidth : foldedWidth }}
        onPointerEnter={(event) => {
          if (event.pointerType !== "touch") setOpen(true);
        }}
        onPointerLeave={(event) => {
          if (event.pointerType !== "touch") setOpen(false);
        }}
        onFocus={(event) => {
          if (event.target.matches(":focus-visible")) setOpen(true);
        }}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
        }}
      >
        {cards.map(({ key, threadRef, shell, status, rank }, index) => {
          const projectKey = `${shell.environmentId}:${shell.projectId}`;
          const project = projects.find(
            (entry) => entry.id === shell.projectId && entry.environmentId === shell.environmentId,
          );
          const title = shell.title.trim() || gt`Thread`;
          const dot = DOTS[open ? rank : index === 0 ? foldedRank : -1];
          return (
            <Tooltip key={key}>
              <TooltipTrigger
                delay={0}
                closeDelay={0}
                render={
                  <button
                    type="button"
                    data-chat-deck-card={key}
                    data-abandons-rename
                    aria-label={status === null ? title : `${title}, ${status.label}`}
                    className={cn(
                      "absolute inset-y-0 left-0 grid size-6 cursor-pointer place-items-center rounded-md border bg-popover transition-[transform,opacity] duration-200 ease-out focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring motion-reduce:transition-none",
                      !open && index >= FOLDED_CARDS && "opacity-0",
                    )}
                    style={{
                      transform: cardTransform(index, open),
                      zIndex: cards.length - index,
                    }}
                    onPointerEnter={() => setPointedAt(threadRef)}
                    onFocus={() => setPointedAt(threadRef)}
                    onContextMenu={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      openMenu({ x: event.clientX, y: event.clientY }, contextMenuSourceOf(event));
                    }}
                    onClick={(event) => {
                      // Only a touch finds the deck folded: the first tap opens it.
                      if (!open) return setOpen(true);
                      // Zero is a key press, which switches without the swap.
                      if (event.detail > 0)
                        beginCardSwap({
                          key,
                          from: event.currentTarget.getBoundingClientRect(),
                          left: activeKey,
                        });
                      void navigate({
                        to: "/$environmentId/$threadId",
                        params: buildThreadRouteParams(threadRef),
                      });
                    }}
                  />
                }
              >
                {project ? (
                  <ProjectFavicon
                    project={project}
                    fallbackProjects={iconFallbacks.get(projectKey) ?? []}
                    className="size-3.5"
                  />
                ) : null}
                {dot ? (
                  <span
                    aria-hidden
                    className={cn(
                      "absolute -top-0.5 -right-0.5 size-2 rounded-full border border-popover",
                      dot.className,
                    )}
                  />
                ) : null}
              </TooltipTrigger>
              <TooltipPopup side="bottom">
                <span dir={textDirection(title)}>{title}</span>
                {status === null ? null : <span className={status.className}> {status.label}</span>}
              </TooltipPopup>
            </Tooltip>
          );
        })}
      </div>
    </div>
  );
}
