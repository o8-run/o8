import { scopedThreadKey } from "@oper8/client-runtime/environment";
import type { ScopedThreadRef } from "@oper8/contracts/environment";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { Maximize2Icon, Minimize2Icon, XIcon } from "lucide-react";
import { type PointerEvent, useEffect, useEffectEvent } from "react";

import { ComposerHandleContext } from "../../composerHandleContext";
import type { SideChatParentPanel } from "../../lib/sideChatPane";
import { cn } from "../../lib/utils";
import { showPanelOnPage } from "../../rightPanelStore";
import { useQuietThreadShell } from "../../state/entities";
import { useEnvironmentShellStatus } from "../../state/shell";
import { textDirection } from "../../textDirection";
import { useThreadPopout } from "../../threadPopoutStore";
import { buildThreadRouteParams, isThreadRouteSnapshotAuthoritative } from "../../threadRoutes";
import { COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS } from "../../workspaceTitlebar";
import ChatView from "../ChatView";
import { SidebarPointerSensor } from "../Sidebar.pointer";
import { PoppedOutThreadState } from "../ThreadPopoutHost";
import { useOpenThreadFamily } from "../ThreadRouteView";
import { BackgroundThreadContext } from "../chat/backgroundThread";
import {
  dropThreadContext,
  endThreadContextDrag,
  moveThreadContextDrag,
} from "../chat/threadContextDrag";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { togglePaneExpanded, useSplitLayoutStore } from "./splitLayoutStore";

function startPaneDrag(event: PointerEvent, thread: ScopedThreadRef, title: string) {
  if (!event.isPrimary || event.button !== 0) return;
  if ((event.target as Element).closest("button")) return;
  void new SidebarPointerSensor({
    event: event.nativeEvent,
    active: thread.threadId,
    options: {
      distance: 6,
      touchNone: true,
      onAttach: () => {},
      onFinish: endThreadContextDrag,
      onDrop: (point) => dropThreadContext(point, [{ ...thread, title }]),
    },
    onStart: () => {},
    onMove: (point) => moveThreadContextDrag(point, { title, count: 1, threads: [thread] }),
    onPending: () => {},
    onAbort: () => {},
    onCancel: () => {},
    onEnd: () => {},
  });
}

/** Clears the window's own buttons where the system draws them over the page's top right. */
export const WINDOW_CONTROLS_INSET_CLASS = "wco:pr-(--workspace-native-controls-inset)";

export function ClosePaneButton(props: {
  readonly className?: string;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  return (
    <div
      className={cn(
        "pointer-events-auto flex items-center [-webkit-app-region:no-drag]",
        props.className,
      )}
    >
      <SharedTooltipTrigger
        render={
          <Button
            variant="ghost-muted"
            size="icon-xs"
            aria-label={gt`Close pane`}
            onClick={props.onClose}
          >
            <XIcon />
          </Button>
        }
        label={gt`Close pane`}
        side="bottom"
      />
    </div>
  );
}

/** A side pane's own controls: over the others and back, and closing it. */
export function PaneButtons(props: { readonly id: string; readonly onClose: () => void }) {
  const gt = useGT();
  const expanded = useSplitLayoutStore((state) => state.expanded === props.id);
  const label = expanded ? gt`Back to its place` : gt`Fill the canvas`;
  return (
    <>
      <SharedTooltipTrigger
        render={
          <Button
            variant="ghost-muted"
            size="icon-xs"
            aria-label={label}
            className="[-webkit-app-region:no-drag]"
            onClick={(event) => {
              event.stopPropagation();
              togglePaneExpanded(props.id);
            }}
          >
            {expanded ? <Minimize2Icon /> : <Maximize2Icon />}
          </Button>
        }
        label={label}
        side="bottom"
      />
      <ClosePaneButton onClose={props.onClose} />
    </>
  );
}

/** A thread beside the main one: its whole chat, without the panels that belong to the main pane. */
export function O8SplitPane(props: {
  readonly threadRef: ScopedThreadRef;
  /** The pane under the window buttons while the sidebar is collapsed. */
  readonly topLeft: boolean;
  /** The pane beside the window buttons on Windows and Linux. */
  readonly topRight: boolean;
  readonly onClose: () => void;
}) {
  const { threadRef } = props;
  const { environmentId, threadId } = threadRef;
  const gt = useGT();
  const navigate = useNavigate();
  const shell = useQuietThreadShell(threadRef);
  const missing =
    isThreadRouteSnapshotAuthoritative(useEnvironmentShellStatus(environmentId)) && shell === null;
  useOpenThreadFamily(threadRef, missing);
  const poppedOut = useThreadPopout(threadRef) !== undefined;
  const title = shell?.title.trim() || gt`Thread`;

  const openAsMain = () =>
    void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(threadRef) });
  const panel: SideChatParentPanel = {
    hostRef: threadRef,
    openToolDiff: openAsMain,
    runShellCommand: openAsMain,
  };
  const showPanel = useEffectEvent(openAsMain);
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- registers this pane with the panel store, which opens the thread as main when something opens in its side panel
  useEffect(() => {
    if (poppedOut) return;
    return showPanelOnPage({ environmentId, threadId }, () => showPanel());
  }, [environmentId, poppedOut, threadId]);

  return (
    <section
      aria-label={title}
      data-side-chat-pane={threadId}
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-background"
    >
      <header
        data-o8-handle=""
        className={cn(
          "flex h-(--workspace-topbar-height) shrink-0 cursor-grab touch-none items-center gap-1 pr-2 pl-(--workspace-gutter-start) select-none",
          props.topLeft && COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS,
          props.topRight && WINDOW_CONTROLS_INSET_CLASS,
        )}
        onClick={openAsMain}
        onPointerDown={(event) => startPaneDrag(event, threadRef, title)}
      >
        <h2
          className="min-w-0 flex-1 truncate text-sm font-medium text-foreground"
          dir={textDirection(title)}
        >
          {title}
        </h2>
        <div className="flex items-center" onClick={(event) => event.stopPropagation()}>
          <PaneButtons id={scopedThreadKey(threadRef)} onClose={props.onClose} />
        </div>
      </header>
      {poppedOut ? (
        <PoppedOutThreadState threadRef={threadRef} />
      ) : shell !== null ? (
        <BackgroundThreadContext value>
          <ComposerHandleContext value={null}>
            <ChatView
              environmentId={environmentId}
              threadId={threadId}
              routeKind="server"
              embedded={panel}
            />
          </ComposerHandleContext>
        </BackgroundThreadContext>
      ) : missing ? (
        <p className="px-5 py-3 text-xs text-muted-foreground">
          <T>This thread is no longer available.</T>
        </p>
      ) : null}
    </section>
  );
}
