import { useAtomValue } from "@effect/atom-react";
import { parseScopedThreadKey, scopedThreadKey } from "@oper8/client-runtime/environment";
import type { EnvironmentThread } from "@oper8/client-runtime/state/models";
import type { ScopedThreadRef } from "@oper8/contracts/environment";
import { useGT } from "gt-react";
import { ScanSearchIcon, SquarePenIcon } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";

import { cn } from "../../lib/utils";
import { useQuietThreadShell } from "../../state/entities";
import { useKnownTerminalSessions } from "../../state/terminalSessions";
import { environmentThreadDetails } from "../../state/threads";
import { textDirection } from "../../textDirection";
import { useUiStateStore } from "../../uiStateStore";
import { resolveThreadLastVisitedAt } from "../Sidebar.logic";
import { SymonMark } from "../o8/O8Wordmark";
import { ThreadTopStatusLabel, resolveSidebarThreadStatus } from "../sidebar/SidebarThreadRow";
import { type Card, REVIEWS_PANE, SYMON_PANE, useCardStore } from "./canvasCards";
import { isMediaPane } from "./canvasMedia";
import { CARD_ICONS, useNameCard } from "./cardNames";
import { goToCard } from "./freeCanvasActions";
import { useFreeCanvas } from "./freeCanvasStore";
import { MAIN_PANE } from "./splitLayout";

/** Further out than this, the text on a card is too small to read. */
export const FAR = 0.55;
const ASKS = new Set(["approval", "input", "action", "request"]);

/**
 * What a card says while the canvas is too far out to read it: its name and how it is doing, at the
 * size the rest of the app is. A photo says enough by itself.
 */
export function CardFace(props: { readonly id: string; readonly mainRef: ScopedThreadRef | null }) {
  const { id } = props;
  const far = useFreeCanvas(
    (state) => state.free && state.view.zoom < FAR && state.cornered !== props.id,
  );
  const card = useCardStore((state) => state.cards[id]);
  if (!far || isMediaPane(id)) return null;
  if (id === SYMON_PANE) return <SymonFace />;
  if (id === REVIEWS_PANE) return <ReviewsFace />;
  if (card) return <ToolFace id={id} card={card} mainRef={props.mainRef} />;
  const threadRef = id === MAIN_PANE ? props.mainRef : parseScopedThreadKey(id);
  return threadRef === null ? <NewChatFace id={id} /> : <ChatFace id={id} threadRef={threadRef} />;
}

/** Where the toolbar of a Changes or Files card ends, at the size the canvas shows it. Set on the
    face, as only it inherits the zoom. */
const TOOLBAR_END = "calc((var(--workspace-topbar-height) + 2.5rem) * var(--o8-zoom))";

function Face(props: {
  readonly id: string;
  readonly title: string;
  readonly icon?: ReactNode;
  readonly children?: ReactNode;
  /** The chat waits for the person, so the theme's accent goes around the card. */
  readonly asks?: boolean;
  /**
   * Only a readable name over the card's own bars, with the card itself small below it. For a page
   * nothing else is covered: the app draws one in front of anything over it.
   */
  readonly strip?: "card" | "page";
  /** The card has a toolbar under its header. The strip covers all of it, never a slice. */
  readonly toolbar?: boolean;
}) {
  return (
    <div
      aria-hidden
      data-o8-face=""
      data-o8-handle=""
      className={cn(
        "pointer-events-auto absolute z-50 flex flex-col gap-1.5 text-sm",
        "inset-0 origin-top-left overflow-hidden rounded-o8-card",
        props.strip ? "rounded-b-none" : "bg-(--o8-pane-fill) px-2.5 pb-2.5",
        props.strip === "page" && "h-8",
        props.asks && "inset-ring-2 inset-ring-primary",
      )}
      style={
        {
          width: "calc(100% * var(--o8-zoom))",
          ...(props.strip === "page" ? {} : { height: "calc(100% * var(--o8-zoom))" }),
          "--o8-toolbar-end": TOOLBAR_END,
          "--o8-corner": "calc(1.7 * var(--o8-zoom))",
          transform: "scale(calc(1 / var(--o8-zoom)))",
        } as CSSProperties
      }
      onClick={() => goToCard(props.id)}
    >
      <div
        className={cn(
          "flex min-w-0 gap-1.5 font-medium text-foreground",
          props.strip ? "shrink-0 items-center bg-(--o8-pane-fill) px-2.5" : "items-start",
          // As thin as it reads: the card's first line starts right under it.
          props.strip === "card" ? "h-5" : props.strip && "h-8",
        )}
        style={
          props.toolbar
            ? { height: "auto", paddingBottom: "max(0px, calc(var(--o8-toolbar-end) - 1.25rem))" }
            : undefined
        }
      >
        {props.icon}
        <span
          className={cn("min-w-0", props.strip ? "truncate" : "line-clamp-2 break-words")}
          dir={textDirection(props.title)}
        >
          {props.title}
        </span>
        {props.strip ? props.children : null}
      </div>
      {props.strip ? null : props.children}
    </div>
  );
}

const SAID_CHARS = 400;

/** The last thing the agent finished saying, without the marks that style it. */
function lastSaid(thread: EnvironmentThread | null): string {
  const rows = thread?.projection.visibleTurnItems ?? [];
  for (let at = rows.length - 1; at >= 0; at--) {
    const item = rows[at]?.item;
    if (item?.type !== "assistant_message" || item.streaming || !item.text.trim()) continue;
    return item.text
      .slice(0, SAID_CHARS)
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/\*\*|`|^[#>\s]+/gm, "")
      .trim();
  }
  return "";
}

const ICON = "size-4 shrink-0 text-muted-foreground";

function ChatFace({ id, threadRef }: { readonly id: string; readonly threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const shell = useQuietThreadShell(threadRef);
  const key = scopedThreadKey(threadRef);
  const visitedHere = useUiStateStore((state) => state.threadLastVisitedAtById[key]);
  const said = useAtomValue(environmentThreadDetails.threadAtom(threadRef), lastSaid);
  if (shell === null) return null;
  const visitedAt = resolveThreadLastVisitedAt(shell.lastVisitedAt, visitedHere);
  const { status, topStatus } = resolveSidebarThreadStatus(shell, visitedAt, null, gt);
  return (
    <Face
      id={id}
      title={shell.title.trim() || gt`Thread`}
      asks={topStatus !== null && topStatus !== undefined && ASKS.has(topStatus.icon)}
    >
      {topStatus ? (
        <span className="text-xs">
          <ThreadTopStatusLabel topStatus={topStatus} status={status} thread={shell} />
        </span>
      ) : null}
      <p
        className="line-clamp-5 text-xs break-words text-muted-foreground"
        dir={textDirection(said)}
      >
        {said}
      </p>
    </Face>
  );
}

function ToolFace(props: {
  readonly id: string;
  readonly card: Card;
  readonly mainRef: ScopedThreadRef | null;
}) {
  const { id, card, mainRef } = props;
  const gt = useGT();
  const nameCard = useNameCard();
  const { tool } = card;
  const busy = useKnownTerminalSessions(card)?.some(
    ({ target, state }) =>
      tool.kind === "terminal" &&
      target.terminalId === tool.terminalId &&
      state.hasRunningSubprocess,
  );
  const shell = useQuietThreadShell(card);
  const [title, about] = nameCard(card);
  // The start of a long path says nothing: its folder does.
  const detail = tool.kind === "files" ? about.split("/").at(-2) : "";
  const ofMain = mainRef !== null && scopedThreadKey(card) === scopedThreadKey(mainRef);
  const Icon = CARD_ICONS[tool.kind];
  return (
    <Face
      id={id}
      title={title}
      icon={<Icon className={ICON} />}
      strip={tool.kind === "web" ? "page" : "card"}
      toolbar={tool.kind === "changes" || tool.kind === "files"}
    >
      <span className="min-w-0 flex-1 truncate text-xs font-normal text-muted-foreground">
        {busy ? <span className="text-info-foreground">{gt`Running`}</span> : null}
        {busy ? null : ofMain ? detail : shell?.title}
      </span>
    </Face>
  );
}

/** A chat with nothing said yet keeps its message box in view, under a name that can be read. */
function NewChatFace({ id }: { readonly id: string }) {
  const gt = useGT();
  return (
    <Face id={id} title={gt`New chat`} icon={<SquarePenIcon className={ICON} />} strip="card" />
  );
}

function ReviewsFace() {
  const gt = useGT();
  return (
    <Face
      id={REVIEWS_PANE}
      title={gt`Reviews`}
      icon={<ScanSearchIcon className={ICON} />}
      strip="card"
    />
  );
}

function SymonFace() {
  const gt = useGT();
  return (
    <Face id={SYMON_PANE} title={gt`Symon`} icon={<SymonMark className={ICON} />} strip="card" />
  );
}
