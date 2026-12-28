import { useAtomValue } from "@effect/atom-react";
import { parseScopedThreadKey, scopedThreadKey } from "@oper8/client-runtime/environment";
import {
  deriveLatestContextWindowSnapshot,
  keptProviderTurns,
  latestProviderTurnTokenUsage,
} from "@oper8/client-runtime/state/context-window";
import type { EnvironmentThreadShell, ThreadStructure } from "@oper8/client-runtime/state/models";
import { isThreadWorking } from "@oper8/client-runtime/state/thread-inbox";
import { turnChanges } from "@oper8/client-runtime/state/thread-repositories";
import type { ScopedThreadRef } from "@oper8/contracts/environment";
import { part, plural, useGT } from "gt-react";
import { create } from "zustand";

import { useFormattingLocale } from "../../i18n/I18nProvider";
import { formatContextWindowTokens } from "../../lib/contextWindow";
import { cn, newMessageId } from "../../lib/utils";
import { useLinkedThreadPullRequestSummary } from "../../state/pullRequests";
import {
  useQuietThreadShell,
  useQuietThreadVisibleTurnItemsValue,
  useThreadCheckpointSummaries,
  useThreadStructureValue,
} from "../../state/entities";
import { providersIgnoringCheckedAtAtom } from "../../state/server";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { selectCompactionRows } from "../chat/threadSelections";
import { threadPullRequestPanelTarget } from "../pullRequest/pullRequestDetail.logic";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { openCard, threadPullRequest } from "./canvasCardActions";
import type { CardTool } from "./canvasCards";
import { FAR } from "./cardFace";
import { useFreeCanvas } from "./freeCanvasStore";
import { MAIN_PANE } from "./splitLayout";

const ALMOST_FULL = 0.85;
/** Work that finished before this window opened is old news. */
const OPENED_AT = Date.now();
/** The run whose changes were looked at, per chat. */
const useLookedAt = create<Readonly<Record<string, string>>>(() => ({}));

type Tone = "good" | "bad" | "warn" | "busy";
interface Status {
  readonly tone: Tone;
  readonly picture: Picture;
  readonly title: string;
  readonly detail?: string;
  readonly action?: { readonly label: string; readonly onClick: () => void };
}

/**
 * One line under a chat card's header that says what changed and offers the next step. It is one
 * line, changed in place: what can stop the chat comes first.
 */
export function CardStatus(props: {
  readonly id: string;
  readonly mainRef: ScopedThreadRef | null;
}) {
  const near = useFreeCanvas(
    (state) => state.free && (state.view.zoom >= FAR || state.cornered === props.id),
  );
  const threadRef = props.id === MAIN_PANE ? props.mainRef : parseScopedThreadKey(props.id);
  const shell = useQuietThreadShell(threadRef);
  return near && threadRef && shell ? <ChatStatus threadRef={threadRef} shell={shell} /> : null;
}

function ChatStatus(props: {
  readonly threadRef: ScopedThreadRef;
  readonly shell: EnvironmentThreadShell;
}) {
  const { threadRef, shell } = props;
  const full = useAlmostFull(threadRef, shell);
  const checks = useChecks(threadRef, shell);
  const finished = useFinished(threadRef, shell);
  const status = full ?? (checks?.tone === "bad" ? checks : (finished ?? checks));
  if (status === null) return null;
  return (
    <div
      role="status"
      data-o8-chrome=""
      className="pointer-events-auto absolute inset-x-0 top-(--workspace-topbar-height) z-10 flex h-8 items-center gap-2 border-y bg-(--o8-pane-fill) pr-2 pl-(--workspace-gutter-start) text-xs"
    >
      <PixelPicture rows={status.picture} tone={status.tone} />
      <span className="shrink-0 font-medium">{status.title}</span>
      <span className="min-w-0 flex-1 truncate text-muted-foreground tabular-nums">
        {status.detail}
      </span>
      {status.action ? (
        <Button variant="secondary" size="xs" onClick={status.action.onClick}>
          {status.action.label}
        </Button>
      ) : null}
    </div>
  );
}

const selectUsage = (structure: ThreadStructure | null) => {
  if (structure === null) return null;
  const providerThread = structure.providerThreads.find(
    ({ id }) => id === structure.thread.activeProviderThreadId,
  );
  return {
    providerThread,
    live: latestProviderTurnTokenUsage(keptProviderTurns(structure), structure, providerThread),
  };
};

function useAlmostFull(threadRef: ScopedThreadRef, shell: EnvironmentThreadShell): Status | null {
  const gt = useGT();
  const locale = useFormattingLocale();
  const usage = useThreadStructureValue(threadRef, selectUsage);
  const compactions = useQuietThreadVisibleTurnItemsValue(threadRef, selectCompactionRows);
  const providers = useAtomValue(providersIgnoringCheckedAtAtom(threadRef.environmentId));
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  const window =
    usage && deriveLatestContextWindowSnapshot(compactions, usage.live, usage.providerThread);
  const most = window?.autoCompactThreshold ?? window?.maxTokens ?? null;
  if (!window || !most || window.usedTokens < most * ALMOST_FULL) return null;
  const canCompact =
    !isThreadWorking(shell) &&
    !shell.hasPendingApprovals &&
    !shell.hasPendingUserInput &&
    providers
      ?.find(({ instanceId }) => instanceId === shell.modelSelection.instanceId)
      ?.slashCommands.some(({ name }) => name === "compact");
  const compact = async () => {
    const result = await startTurn({
      environmentId: threadRef.environmentId,
      input: {
        threadId: threadRef.threadId,
        message: { messageId: newMessageId(), role: "user", text: "/compact", attachments: [] },
        modelSelection: shell.modelSelection,
        runtimeMode: shell.runtimeMode,
        interactionMode: shell.interactionMode,
        createdAt: new Date().toISOString(),
      },
    });
    if (result._tag === "Failure")
      toastManager.add({ type: "error", title: gt`Failed to compact context.` });
  };
  const used = formatContextWindowTokens(window.usedTokens, locale);
  const total = formatContextWindowTokens(most, locale);
  return {
    tone: "warn",
    picture: NEARLY_FULL,
    title: gt`Chat almost full`,
    detail: gt`${{ used }} of ${{ total }}`,
    ...(canCompact ? { action: { label: gt`Compact`, onClick: () => void compact() } } : {}),
  };
}

function useChecks(threadRef: ScopedThreadRef, shell: EnvironmentThreadShell): Status | null {
  const gt = useGT();
  const openTool = useOpenTool(threadRef);
  const target = threadPullRequestPanelTarget(shell);
  const link = shell.pullRequests.find(({ number, url }) => number === target?.number && url);
  const summary = useLinkedThreadPullRequestSummary(
    threadRef.environmentId,
    shell.projectId,
    link ?? null,
  );
  const known = summary ?? link?.snapshot;
  const tool = threadPullRequest(shell);
  if (!known?.checksState || !tool || known.state !== "open") return null;
  const common = {
    detail: `#${target?.number} ${known.title}`,
    action: { label: gt`Open`, onClick: () => openTool(tool) },
  };
  switch (known.checksState) {
    case "failing":
      return { tone: "bad", picture: CROSS, title: gt`Checks failed`, ...common };
    case "pending":
      return { tone: "busy", picture: DOTS, title: gt`Checks running`, ...common };
    case "passing":
      return { tone: "good", picture: CHECK, title: gt`Checks passed`, ...common };
    default:
      return null;
  }
}

function useFinished(threadRef: ScopedThreadRef, shell: EnvironmentThreadShell): Status | null {
  const gt = useGT();
  const openTool = useOpenTool(threadRef);
  const key = scopedThreadKey(threadRef);
  const lookedAt = useLookedAt((state) => state[key]);
  const run = shell.latestRun;
  const turn = useThreadCheckpointSummaries(threadRef).findLast(
    ({ runId }) => runId === run?.runId,
  );
  if (!turn || turn.runId === lookedAt || isThreadWorking(shell)) return null;
  if (Date.parse(turn.completedAt) < OPENED_AT) return null;
  const { count, additions, deletions } = turnChanges(turn).totals;
  if (count === 0) return null;
  return {
    tone: "good",
    picture: BARS,
    title: gt`Work finished`,
    detail: `${gt`${plural(
      { count },
      { one: part`${{ count }} file`, other: part`${{ count }} files` },
    )}`}, +${additions} −${deletions}`,
    action: {
      label: gt`Review`,
      onClick: () => {
        if (openTool({ kind: "changes" })) useLookedAt.setState({ [key]: turn.runId });
      },
    },
  };
}

function useOpenTool(threadRef: ScopedThreadRef) {
  const gt = useGT();
  return (tool: CardTool) => {
    const opened = openCard(threadRef, tool) !== null;
    if (!opened) toastManager.add({ type: "error", title: gt`The workspace is full` });
    return opened;
  };
}

/** A small picture on a grid of seven by seven: `#` in the line's colour, `-` for what was removed. */
type Picture = readonly string[];
const CHECK: Picture = ["", "......#", ".....#", "#...#", ".#.#", "..#"];
const CROSS: Picture = ["", ".#...#", "..#.#", "...#", "..#.#", ".#...#"];
const DOTS: Picture = ["", "", "", ".#.#.#"];
const NEARLY_FULL: Picture = ["#######", "#######", "#######", "#######", "#######", "###"];
const BARS: Picture = ["#", "##", "###", "####", "-", "--"];
const TONES: Readonly<Record<Tone, string>> = {
  good: "text-success",
  bad: "text-destructive",
  warn: "text-warning",
  busy: "text-info",
};
const SEVEN = [0, 1, 2, 3, 4, 5, 6];

function PixelPicture({ rows, tone }: { readonly rows: Picture; readonly tone: Tone }) {
  return (
    <svg viewBox="0 0 34 34" aria-hidden className={cn("size-4 shrink-0", TONES[tone])}>
      {SEVEN.flatMap((y) =>
        SEVEN.map((x) => {
          const mark = rows[y]?.[x];
          return (
            <rect
              key={`${x}:${y}`}
              x={x * 5}
              y={y * 5}
              width={4}
              height={4}
              rx={1}
              className={
                mark === "#"
                  ? "fill-current"
                  : mark === "-"
                    ? "fill-destructive"
                    : "fill-foreground/15"
              }
            />
          );
        }),
      )}
    </svg>
  );
}
