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
import {
  ThreadTopStatusLabel,
  TopStatusIcon,
  resolveSidebarThreadStatus,
} from "../sidebar/SidebarThreadRow";
import { type Card, REVIEWS_PANE, SYMON_PANE, isCardPane, useCardStore } from "./canvasCards";
import { isMediaPane } from "./canvasMedia";
import { CARD_ICONS, useNameCard } from "./cardNames";
import { type CardStep, useCardStep } from "./cardSteps";
import { goToCard } from "./freeCanvasActions";
import { MAIN_PANE } from "./splitLayout";

const ASKS = new Set(["approval", "input", "action", "request"]);

/**
 * What a card says while it is too small to read or to use: its name and how it is doing, at the
 * size the rest of the app is, and as much of its text as fits. A photo says enough by itself.
 */
export function CardFace(props: { readonly id: string; readonly mainRef: ScopedThreadRef | null }) {
  const { id } = props;
  const card = useCardStore((state) => state.cards[id]);
  const own = isCardPane(id);
  const threadRef = own ? null : id === MAIN_PANE ? props.mainRef : parseScopedThreadKey(id);
  // A chat with nothing said yet has only its message box to show.
  const step = useCardStep(id, threadRef === null);
  if (step === "full" || step === "bare" || isMediaPane(id)) return null;
  if (id === SYMON_PANE) return <SymonFace step={step} />;
  if (id === REVIEWS_PANE) return <ReviewsFace step={step} />;
  if (card) return <ToolFace id={id} step={step} card={card} mainRef={props.mainRef} />;
  return threadRef === null ? (
    <NewChatFace id={id} step={step} />
  ) : (
    <ChatFace id={id} step={step} threadRef={threadRef} />
  );
}

type FaceStep = Exclude<CardStep, "full" | "bare">;

/**
 * Where the header of a chat, and the header and toolbar of any other card, end at the size the canvas
 * shows them, so a name covers all of it and never a slice. Set on the face, as only it inherits the zoom.
 */
const HEADER_END = "calc(var(--workspace-topbar-height) * var(--o8-zoom))";
const TOOLBAR_END = "calc((var(--workspace-topbar-height) + 2.5rem) * var(--o8-zoom))";

/** Where a file name or an address may go on in the next line: before its ending, after a slash. */
const BREAKS = /(?=\.[a-z])|(?<=\/)(?=\w)/gi;

function Face(props: {
  readonly id: string;
  readonly step: FaceStep;
  readonly title: string;
  readonly icon?: ReactNode;
  /** How it is doing, or what more there is to say of it. */
  readonly status?: ReactNode;
  readonly text?: string;
  /** The chat waits for the person, so the theme's accent goes around the card. */
  readonly asks?: boolean;
  readonly chat?: boolean;
}) {
  const { step, title, text } = props;
  const live = step === "live";
  const name = (
    <span
      className={cn(
        "min-w-0",
        live
          ? "truncate"
          : step === "name"
            ? "line-clamp-3 wrap-anywhere"
            : "line-clamp-2 break-words",
      )}
      dir={textDirection(title)}
    >
      {/\s/.test(title) ? title : title.replace(BREAKS, "\u200b")}
    </span>
  );
  return (
    <div
      aria-hidden
      data-o8-face={step}
      data-o8-handle=""
      className={cn(
        "pointer-events-auto absolute inset-0 z-50 flex origin-top-left flex-col gap-1.5 overflow-hidden rounded-o8-card",
        "transition-opacity duration-150 ease-out motion-reduce:transition-none starting:opacity-0",
        !live && "bg-(--o8-pane-fill)",
        (step === "text" || step === "line") && "p-2.5",
        step === "name" && "@container-size items-center justify-center p-1 text-center",
        props.asks && "inset-ring-2 inset-ring-primary",
      )}
      style={
        {
          width: "calc(100% * var(--o8-zoom))",
          height: "calc(100% * var(--o8-zoom))",
          "--o8-top": props.chat ? HEADER_END : TOOLBAR_END,
          "--o8-corner": "calc(1.7 * var(--o8-zoom))",
          transform: "scale(calc(1 / var(--o8-zoom)))",
        } as CSSProperties
      }
      onClick={() => goToCard(props.id)}
    >
      {live ? (
        <div
          data-o8-face-name=""
          className={cn(
            "flex h-[max(1.25rem,var(--o8-top))] min-w-0 shrink-0 items-center gap-1.5 bg-(--o8-pane-fill) px-2.5 text-sm font-medium text-foreground",
            // Messages scroll away under the name, as they do under the chat's own header.
            props.chat &&
              "relative after:absolute after:inset-x-0 after:top-full after:h-3 after:bg-linear-to-b after:from-(--o8-pane-fill) after:to-transparent",
          )}
        >
          {props.icon}
          {name}
          {props.status}
        </div>
      ) : step === "name" ? (
        <>
          <div className="flex shrink-0 [@container(max-height:3.75rem)]:hidden">{props.icon}</div>
          <div className="max-h-[round(down,100cqh-0.5rem,1lh)] max-w-full overflow-hidden text-xs font-medium text-foreground">
            {name}
          </div>
        </>
      ) : (
        <>
          <div className="text-sm font-medium text-foreground">{name}</div>
          {props.status}
          {/* Whole lines only: the last one is not cut through by the card's edge. */}
          <div className="min-h-0 flex-1">
            <p
              className={cn(
                "max-h-[round(down,100%,1lh)] overflow-hidden break-words",
                step === "text"
                  ? "text-sm whitespace-pre-line text-foreground/80"
                  : "line-clamp-5 text-xs text-muted-foreground",
              )}
              dir={textDirection(text ?? "")}
            >
              {text}
            </p>
          </div>
        </>
      )}
    </div>
  );
}

const SAID_CHARS = 1200;

/** The last thing the agent finished saying, without the marks that style it. */
function lastSaid(thread: EnvironmentThread | null): string {
  const rows = thread?.projection.visibleTurnItems ?? [];
  for (let at = rows.length - 1; at >= 0; at--) {
    const item = rows[at]?.item;
    if (item?.type !== "assistant_message" || item.streaming || !item.text.trim()) continue;
    return item.text
      .slice(0, SAID_CHARS)
      .replace(/^```.*$/gm, "")
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/^(\s*)[-*+] /gm, "$1• ")
      .replace(/\*\*|`|^[#>]+ */gm, "")
      .replace(/\n{2,}/g, "\n\n")
      .trim();
  }
  return "";
}

const ICON = "size-4 shrink-0 text-muted-foreground";

function ChatFace(props: {
  readonly id: string;
  readonly step: FaceStep;
  readonly threadRef: ScopedThreadRef;
}) {
  const { step, threadRef } = props;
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
      id={props.id}
      step={step}
      chat
      title={shell.title.trim() || gt`Thread`}
      asks={topStatus !== null && topStatus !== undefined && ASKS.has(topStatus.icon)}
      icon={
        topStatus && step === "name" ? (
          <TopStatusIcon icon={topStatus.icon} className={cn("size-4", topStatus.className)} />
        ) : null
      }
      status={
        topStatus ? (
          <span className={cn("text-xs", step === "live" && "ml-auto shrink-0")}>
            <ThreadTopStatusLabel topStatus={topStatus} status={status} thread={shell} />
          </span>
        ) : null
      }
      text={said}
    />
  );
}

function ToolFace(props: {
  readonly id: string;
  readonly step: FaceStep;
  readonly card: Card;
  readonly mainRef: ScopedThreadRef | null;
}) {
  const { id, step, card, mainRef } = props;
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
      step={step}
      title={title}
      icon={<Icon className={ICON} />}
      status={
        <span className="min-w-0 flex-1 truncate text-xs font-normal text-muted-foreground">
          {busy ? <span className="text-info-foreground">{gt`Running`}</span> : null}
          {busy ? null : ofMain ? detail : shell?.title}
        </span>
      }
    />
  );
}

/** A chat with nothing said yet keeps its message box in view, under a name that can be read. */
function NewChatFace({ id, step }: { readonly id: string; readonly step: FaceStep }) {
  const gt = useGT();
  return (
    <Face id={id} step={step} chat title={gt`New chat`} icon={<SquarePenIcon className={ICON} />} />
  );
}

function ReviewsFace({ step }: { readonly step: FaceStep }) {
  const gt = useGT();
  return (
    <Face
      id={REVIEWS_PANE}
      step={step}
      title={gt`Reviews`}
      icon={<ScanSearchIcon className={ICON} />}
    />
  );
}

function SymonFace({ step }: { readonly step: FaceStep }) {
  const gt = useGT();
  return (
    <Face id={SYMON_PANE} step={step} title={gt`Symon`} icon={<SymonMark className={ICON} />} />
  );
}
