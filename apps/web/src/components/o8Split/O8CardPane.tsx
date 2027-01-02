import { useAtomValue } from "@effect/atom-react";
import {
  parseScopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
  scopedThreadKey,
} from "@oper8/client-runtime/environment";
import type { EnvironmentId, ProjectId } from "@oper8/contracts/baseSchemas";
import type { ScopedThreadRef } from "@oper8/contracts/environment";
import type { IssueTrackerKind } from "@oper8/contracts/issue";
import type { PullRequestRef } from "@oper8/contracts/pullRequest";
import { projectScriptCwd } from "@oper8/shared/projectScripts";
import { resolveTerminalSessionLabel } from "@oper8/shared/terminalLabelsCopy";
import { fileBasename } from "@oper8/shared/path";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { PanelRightIcon, ScanSearchIcon } from "lucide-react";
import {
  type ReactNode,
  Suspense,
  lazy,
  use,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";

import { isBrowserPreviewFile } from "../../browser/openFileInPreview";
import { ComposerHandleContext } from "../../composerHandleContext";
import { useThreadFilesMutationId, useWorkspaceMutationId } from "../../hooks/useWorkspaceRevision";
import { trackRequiredChunkLoad } from "../../lib/chunkReloadGuard";
import { lazyPanel } from "../../lib/lazyPanel";
import { cn } from "../../lib/utils";
import { previewNavStatus, useThreadPreviewState } from "../../previewStateStore";
import { useProject, useQuietThreadShell, useThreadWorkspace } from "../../state/entities";
import { primaryServerKeybindingsAtom, serverEnvironment } from "../../state/server";
import { useEnvironmentShellStatus } from "../../state/shell";
import { useKnownTerminalSessions } from "../../state/terminalSessions";
import { textDirection } from "../../textDirection";
import { isThreadRouteSnapshotAuthoritative } from "../../threadRoutes";
import { COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS } from "../../workspaceTitlebar";
import { IssueDetailPanel, loadPullRequestDetailPanel } from "../chat/rightPanelSurfacePreload";
import { ThreadSubagentsPanel } from "../chat/ThreadSubagentsPanel";
import { PersistentThreadTerminalPanel } from "../PersistentThreadTerminals";
import { pullRequestPanelContext } from "../pullRequest/pullRequestDetail.logic";
import { usePreviewSession } from "../preview/usePreviewSession";
import { getConfiguredPreviewUrls } from "../preview/previewEmptyStateLogic";
import { O8ReviewsList } from "../o8/O8ReviewsList";
import { SymonMark } from "../o8/O8Wordmark";
import { SymonConversation } from "../symon/SymonPage";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { toastManager } from "../ui/toast";
import {
  type Card,
  type CardTool,
  REVIEWS_PANE,
  SYMON_PANE,
  setCardTool,
  useCardStore,
} from "./canvasCards";
import {
  canMoveToPanel,
  closePanes,
  endTerminalCard,
  moveCardToPanel,
  openCard,
  openChatHere,
  putPanesAside,
  removePanes,
  reopenPage,
  startTerminal,
} from "./canvasCardActions";
import { CARD_ICONS, useCardNames } from "./cardNames";
import { PaneButtons, WINDOW_CONTROLS_INSET_CLASS } from "./O8SplitPane";
import { togglePaneExpanded } from "./splitLayoutStore";
import { useKeptPageLook } from "./useKeptPageLook";
import { type PaneDrag, usePaneDrag } from "./usePaneDrag";

const PreviewPanel = lazyPanel(async () => ({
  default: (await import("../preview/PreviewPanel")).PreviewPanel,
}));
const DiffPanel = lazyPanel(() => import("../DiffPanel"));
const FilePreviewPanel = lazyPanel(() => import("../files/FilePreviewPanel"));
const CodeMapCard = lazyPanel(() => import("../o8CodeMap/CodeMapCard"));
const NotesEditor = lazyPanel(async () => ({
  default: (await import("../files/NotesEditor")).NotesEditor,
}));

const PullRequestDetailPanel = lazy(() => trackRequiredChunkLoad(loadPullRequestDetailPanel));

const NO_SHORTCUTS = {
  terminalFocus: false,
  terminalOpen: false,
  previewFocus: false,
  previewOpen: false,
  isWeb: false,
  isDesktop: false,
};

type ToolOf<Kind extends CardTool["kind"]> = Extract<CardTool, { readonly kind: Kind }>;

interface CardProps {
  readonly id: string;
  readonly card: Card;
  /** The main pane's thread, whose side panel is the one on screen. */
  readonly mainKey: string | null;
  readonly topLeft: boolean;
  readonly topRight: boolean;
  readonly drag: PaneDrag;
  /** False while the side panel covers the canvas: a desktop page shows through what covers it. */
  readonly visible: boolean;
}

/** One of the side panel's tools in a pane of its own. */
export function O8CardPane(props: Omit<CardProps, "card">) {
  const card = useCardStore((state) => state.cards[props.id]);
  if (props.id === SYMON_PANE) return <SymonCard {...props} />;
  if (props.id === REVIEWS_PANE) return <ReviewsCard {...props} />;
  if (!card) return null;
  const { tool } = card;
  switch (tool.kind) {
    case "web":
      return <WebCard key={tool.tabId} {...props} card={card} tool={tool} />;
    case "terminal":
      return <TerminalCard {...props} card={card} tool={tool} />;
    case "files":
      return <FilesCard {...props} card={card} tool={tool} />;
    case "pull-request":
      return <PullRequestCard {...props} card={card} tool={tool} />;
    case "issue":
      return <IssueCard {...props} card={card} tool={tool} />;
    case "map":
      return <MapCard {...props} card={card} tool={tool} />;
    case "changes":
    case "notes":
    case "subagents":
      return <PlainCard {...props} card={card} kind={tool.kind} />;
  }
}

function CardFrame(
  props: CardProps & {
    readonly title: string;
    readonly onClose?: () => void;
    readonly children: ReactNode;
  },
) {
  const { id, card } = props;
  const gt = useGT();
  const ofMain = scopedThreadKey(card) === props.mainKey;
  const shell = useQuietThreadShell(card);
  const missing =
    isThreadRouteSnapshotAuthoritative(useEnvironmentShellStatus(card.environmentId)) &&
    shell === null;
  const Icon = CARD_ICONS[card.tool.kind];
  return (
    <section
      aria-label={props.title}
      // The main chat leaves the keys pressed in here alone.
      data-side-chat-pane={id}
      data-o8-web-card={card.tool.kind === "web" ? card.tool.tabId : undefined}
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-background"
    >
      <CardHeader
        {...props}
        icon={<Icon className="mr-1 size-4 shrink-0 text-muted-foreground" />}
        detail={ofMain ? "" : (shell?.title.trim() ?? "")}
        onClose={props.onClose ?? (() => putPanesAside([id]))}
      >
        {ofMain && canMoveToPanel(card.tool) ? (
          <SharedTooltipTrigger
            render={
              <Button
                variant="ghost-muted"
                size="icon-xs"
                aria-label={gt`Move to side panel`}
                onClick={() => moveCardToPanel(id)}
              >
                <PanelRightIcon />
              </Button>
            }
            label={gt`Move to side panel`}
            side="bottom"
          />
        ) : null}
      </CardHeader>
      <div className="relative mx-1.5 mb-1.5 flex min-h-0 flex-1 flex-col overflow-hidden rounded-o8-card-inner">
        {missing ? (
          <p className="p-3 text-xs text-muted-foreground">
            <T>This thread is no longer available.</T>
          </p>
        ) : (
          <Suspense fallback={null}>{props.children}</Suspense>
        )}
      </div>
    </section>
  );
}

function CardHeader(
  props: Pick<CardProps, "id" | "topLeft" | "topRight" | "drag"> & {
    readonly icon: ReactNode;
    readonly title: string;
    readonly detail: string;
    readonly onClose: () => void;
    readonly children?: ReactNode;
  },
) {
  const { id, title, detail } = props;
  return (
    <header
      data-o8-handle=""
      className={cn(
        "flex h-(--workspace-topbar-height) shrink-0 cursor-grab touch-none items-center gap-1 pr-2 pl-(--workspace-gutter-start) select-none active:cursor-grabbing",
        props.topLeft && COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS,
        props.topRight && WINDOW_CONTROLS_INSET_CLASS,
      )}
      onDoubleClick={(event) => {
        if (!(event.target as Element).closest("button")) togglePaneExpanded(id);
      }}
      {...usePaneDrag(props.drag)}
    >
      {props.icon}
      <h2
        className="min-w-0 truncate text-sm font-medium text-muted-foreground"
        dir={textDirection(title)}
      >
        {title}
      </h2>
      <p
        className="min-w-0 flex-1 truncate pl-1 text-xs text-muted-foreground/70"
        dir={textDirection(detail)}
      >
        {detail}
      </p>
      {props.children}
      <PaneButtons id={id} onClose={props.onClose} />
    </header>
  );
}

/** Symon beside the work: the same conversation as his page. */
function SymonCard(props: Omit<CardProps, "card">) {
  const gt = useGT();
  return (
    <section
      aria-label={gt`Symon`}
      data-side-chat-pane={props.id}
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-background"
    >
      <SymonConversation covered={!props.visible}>
        {({ reachable, thinking }) => (
          <CardHeader
            {...props}
            icon={<SymonMark aria-hidden className="mr-1 size-4 shrink-0 text-muted-foreground" />}
            title={gt`Symon`}
            detail={
              reachable ? (thinking ? gt`Working on it` : "") : gt`Can't be reached right now`
            }
            onClose={() => putPanesAside([props.id])}
          />
        )}
      </SymonConversation>
    </section>
  );
}

/**
 * Every project's reviews. What one leads to opens beside it, except a pull request without a chat
 * to keep its card, which opens on its own page.
 */
function ReviewsCard(props: Omit<CardProps, "card">) {
  const { id, mainKey } = props;
  const gt = useGT();
  const navigate = useNavigate();
  const beside = { beside: id, side: "right" } as const;
  const full = () => toastManager.add({ type: "error", title: gt`The workspace is full` });
  return (
    <section
      aria-label={gt`Reviews`}
      data-side-chat-pane={id}
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-background"
    >
      <CardHeader
        {...props}
        icon={<ScanSearchIcon className="mr-1 size-4 shrink-0 text-muted-foreground" />}
        title={gt`Reviews`}
        detail=""
        onClose={() => putPanesAside([id])}
      />
      <O8ReviewsList
        onOpenThread={(environmentId, threadId) => {
          const key = scopedThreadKey(scopeThreadRef(environmentId, threadId));
          if (key !== mainKey && !openChatHere(key, beside)) full();
        }}
        onOpenPullRequest={({ environmentId, threadId, ...pullRequest }) => {
          const ref =
            threadId === null
              ? mainKey === null
                ? null
                : parseScopedThreadKey(mainKey)
              : scopeThreadRef(environmentId, threadId);
          if (ref === null) {
            const { projectId, host, repository, number } = pullRequest;
            void navigate({
              to: "/pull-requests",
              search: {
                involvement: "all",
                state: "all",
                repository,
                number,
                selectedHost: host,
                selectedProjectId: projectId,
                selectedEnvironmentId: environmentId,
              },
            });
            return;
          }
          const tool: CardTool = { kind: "pull-request", environmentId, ...pullRequest };
          if (openCard(ref, tool, beside) === null) full();
        }}
      />
    </section>
  );
}

export function useCardProject(threadRef: ScopedThreadRef) {
  const workspace = useThreadWorkspace(threadRef);
  const project = useProject(
    workspace ? scopeProjectRef(threadRef.environmentId, workspace.projectId) : null,
  );
  const cwd = project
    ? projectScriptCwd({
        project: { cwd: project.workspaceRoot },
        worktreePath: workspace?.worktreePath ?? null,
      })
    : null;
  return { project, cwd };
}

const hostOf = (url: string) => {
  try {
    return new URL(url).host || url;
  } catch {
    return url;
  }
};

function WebCard(props: CardProps & { readonly tool: ToolOf<"web"> }) {
  const { id, card, tool } = props;
  const names = useCardNames();
  usePreviewSession(card);
  const { project } = useCardProject(card);
  const { sessions, desktopByTabId, listLoaded } = useThreadPreviewState(card);
  const session = sessions[tool.tabId] ?? null;
  const status = previewNavStatus(session, desktopByTabId[tool.tabId] ?? null);
  const url = status._tag === "Idle" ? undefined : status.url;
  const title = status._tag === "Idle" ? "" : status.title.trim() || hostOf(status.url);

  const seenRef = useRef(false);
  const follow = useEffectEvent(
    async (tab: { readonly present: boolean; readonly url: string | undefined }) => {
      if (tab.present) {
        seenRef.current = true;
        if (tab.url !== undefined && tab.url !== tool.url)
          setCardTool(id, { ...tool, url: tab.url });
        return;
      }
      if (seenRef.current) return removePanes([id]);
      seenRef.current = true;
      await reopenPage(id);
    },
  );
  const present = session !== null;
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- follows a tab the server owns: remembers its address, reopens one that ended with the app, and closes with one closed elsewhere
  useEffect(() => {
    if (present || listLoaded) void follow({ present, url });
  }, [present, listLoaded, url]);

  return (
    <CardFrame {...props} title={title || names.web} onClose={() => void closePanes([id])}>
      {present ? (
        <PreviewPanel
          mode="embedded"
          threadRef={card}
          tabId={tool.tabId}
          configuredUrls={getConfiguredPreviewUrls(project?.scripts)}
          visible={props.visible}
        />
      ) : null}
    </CardFrame>
  );
}

function TerminalCard(props: CardProps & { readonly tool: ToolOf<"terminal"> }) {
  const { id, card, tool } = props;
  const { terminalId } = tool;
  const messages = useMessages();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const mainComposer = use(ComposerHandleContext);
  const summary = useKnownTerminalSessions(card)?.find(
    (session) => session.target.terminalId === terminalId,
  )?.state.summary;
  const title = resolveTerminalSessionLabel(terminalId, summary, messages);
  const openBeside = (side: "right" | "bottom") => startTerminal(card, { beside: id, side });
  return (
    <CardFrame {...props} title={title} onClose={() => void closePanes([id], title)}>
      <PersistentThreadTerminalPanel
        visible={props.visible}
        threadRef={card}
        surface={{
          id: `terminal:${terminalId}`,
          kind: "terminal",
          resourceId: terminalId,
          terminalIds: [terminalId],
          activeTerminalId: terminalId,
        }}
        launchContext={null}
        keybindings={keybindings}
        onAddTerminalContext={(selection) => mainComposer?.current?.addTerminalContext(selection)}
        onSplitTerminal={() => openBeside("right")}
        onSplitTerminalVertical={() => openBeside("bottom")}
        onNewTerminal={() => startTerminal(card)}
        onActiveTerminalChange={() => {}}
        // The shell ended, or its own close button already asked.
        onCloseTerminal={() => endTerminalCard(id)}
      />
    </CardFrame>
  );
}

function FilesCard(props: CardProps & { readonly tool: ToolOf<"files"> }) {
  const { id, card, tool } = props;
  const names = useCardNames();
  const { project, cwd } = useCardProject(card);
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const availableEditors = useAtomValue(
    serverEnvironment.configValueAtom(card.environmentId),
    (config) => config?.availableEditors,
  );
  const mutationId = useThreadFilesMutationId(card, null);
  const looks = useKeptPageLook(
    props.visible && tool.path !== null && isBrowserPreviewFile(tool.path),
  );
  const workspaceMutationId = looks === 0 ? mutationId : `${mutationId ?? ""}:look:${looks}`;
  const [pendingPath, setPendingPath] = useState<string | null>(null);
  const { path } = tool;
  return (
    <CardFrame {...props} title={path === null ? names.files : fileBasename(path)}>
      {project && cwd !== null ? (
        <FilePreviewPanel
          environmentId={card.environmentId}
          cwd={cwd}
          projectName={project.title}
          dialog
          projectId={project.id}
          threadRef={card}
          composerDraftTarget={card}
          keybindings={keybindings}
          availableEditors={availableEditors ?? []}
          openInShortcutEnabled={false}
          relativePath={path}
          revealLine={null}
          revealRequestId={0}
          onOpenFile={(next) => setCardTool(id, { kind: "files", path: next })}
          onNavigateFolder={(folder, folderTrail) =>
            setCardTool(id, {
              kind: "files",
              path: folder || null,
              ...(folderTrail === folder ? {} : { folderTrail }),
            })
          }
          folderTrail={tool.folderTrail}
          onPendingChange={(next, pending) => setPendingPath(pending ? next : null)}
          selectedFilePending={path !== null && pendingPath === path}
          workspaceMutationId={workspaceMutationId}
        />
      ) : null}
    </CardFrame>
  );
}

/** Opens a linked pull request or issue beside the card it was linked from. */
function openLinked(id: string, card: Card, tool: CardTool): void {
  const { environmentId } = card.tool as { readonly environmentId?: string };
  openCard(card, environmentId === undefined ? tool : ({ ...tool, environmentId } as CardTool), {
    beside: id,
    side: "bottom",
  });
}

const pullRequestTool = (reference: PullRequestRef): CardTool => ({
  kind: "pull-request",
  projectId: reference.projectId,
  repository: reference.repository,
  number: reference.number,
  ...(reference.host ? { host: reference.host } : {}),
});

function PullRequestCard(props: CardProps & { readonly tool: ToolOf<"pull-request"> }) {
  const { id, card, tool } = props;
  const names = useCardNames();
  const shell = useQuietThreadShell(card);
  return (
    <CardFrame {...props} title={`${names["pull-request"]} #${tool.number}`}>
      <PullRequestDetailPanel
        environmentId={(tool.environmentId as EnvironmentId | undefined) ?? card.environmentId}
        shortcutsEnabled={false}
        getShortcutContext={() => NO_SHORTCUTS}
        threadRef={card}
        composerDraftTarget={card}
        reference={{
          projectId: tool.projectId as ProjectId,
          ...(tool.host ? { host: tool.host } : {}),
          repository: tool.repository,
          number: tool.number,
        }}
        context={shell ? pullRequestPanelContext(shell, tool) : "page"}
        onSelectPullRequest={(reference) => openLinked(id, card, pullRequestTool(reference))}
      />
    </CardFrame>
  );
}

function IssueCard(props: CardProps & { readonly tool: ToolOf<"issue"> }) {
  const { id, card, tool } = props;
  const names = useCardNames();
  return (
    <CardFrame {...props} title={`${names.issue} ${tool.key}`}>
      <IssueDetailPanel
        environmentId={(tool.environmentId as EnvironmentId | undefined) ?? card.environmentId}
        reference={{
          projectId: tool.projectId as ProjectId,
          tracker: tool.tracker as IssueTrackerKind,
          ...(tool.host ? { host: tool.host } : {}),
          scope: tool.scope,
          key: tool.key,
        }}
        url={tool.url}
        threadRef={card}
        onSelectPullRequest={(reference) => openLinked(id, card, pullRequestTool(reference))}
        onSelectIssue={({ host, ...reference }) =>
          openLinked(id, card, { kind: "issue", ...reference, ...(host ? { host } : {}) })
        }
      />
    </CardFrame>
  );
}

function MapCard(props: CardProps & { readonly tool: ToolOf<"map"> }) {
  const { id, card, tool, mainKey } = props;
  const names = useCardNames();
  const { project } = useCardProject(card);
  return (
    <CardFrame {...props} title={names.map}>
      {project ? (
        <CodeMapCard
          key={project.id}
          id={id}
          threadRef={card}
          projectId={project.id}
          projectName={project.title}
          path={tool.path}
          mainKey={mainKey}
        />
      ) : null}
    </CardFrame>
  );
}

function PlainCard(props: CardProps & { readonly kind: "changes" | "notes" | "subagents" }) {
  const { card, kind } = props;
  const names = useCardNames();
  const { project } = useCardProject(card);
  return (
    <CardFrame {...props} title={names[kind]}>
      {kind === "changes" ? (
        <ChangesContent threadRef={card} visible={props.visible} />
      ) : kind === "subagents" ? (
        <ThreadSubagentsPanel threadRef={card} />
      ) : project ? (
        <NotesEditor environmentId={card.environmentId} cwd={project.workspaceRoot} />
      ) : null}
    </CardFrame>
  );
}

function ChangesContent(props: { readonly threadRef: ScopedThreadRef; readonly visible: boolean }) {
  return (
    <DiffPanel
      mode="embedded"
      threadRef={props.threadRef}
      composerDraftTarget={props.threadRef}
      workspaceMutationId={useWorkspaceMutationId(props.threadRef)}
      visible={props.visible}
    />
  );
}
