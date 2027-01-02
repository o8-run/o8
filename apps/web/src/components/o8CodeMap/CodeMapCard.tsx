import { useAtomValue } from "@effect/atom-react";
import {
  scopeProjectRef,
  scopeThreadRef,
  scopedThreadKey,
} from "@oper8/client-runtime/environment";
import { thrownErrorMessage } from "@oper8/client-runtime/errors";
import { formatRelativeTimeLabel } from "@oper8/client-runtime/relative-time";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@oper8/client-runtime/state/runtime";
import type { ProjectId, ThreadId } from "@oper8/contracts/baseSchemas";
import type { ScopedThreadRef } from "@oper8/contracts/environment";
import type { O8CodeMapChange, O8CodeMapInput } from "@oper8/contracts/o8CodeMap";
import { serializeComposerFileLink } from "@oper8/shared/composerTrigger";
import { T, useGT, useMessages } from "gt-react";
import { useState } from "react";

import { useNewThreadHandler } from "../../hooks/useHandleNewThread";
import { o8CodeMap } from "../../state/o8CodeMap";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { textDirection } from "../../textDirection";
import { setCardTool } from "../o8Split/canvasCards";
import { openCard, openChatHere } from "../o8Split/canvasCardActions";
import { bringChatBack } from "../o8Split/freeCanvasActions";
import { useFreeCanvas } from "../o8Split/freeCanvasStore";
import { MenuItem, MenuItemDetail, MenuItemLabel } from "../ui/menu";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { CodeMap } from "./CodeMap";

/** The map of a chat's project in a pane of the canvas, and what a block of it leads to. */
export default function CodeMapCard(props: {
  readonly id: string;
  readonly threadRef: ScopedThreadRef;
  readonly projectId: ProjectId;
  readonly projectName: string;
  readonly path: string;
  readonly mainKey: string | null;
}) {
  const { id, threadRef, projectId, path } = props;
  const { environmentId } = threadRef;
  const gt = useGT();
  const m = useMessages();
  const startThread = useNewThreadHandler();
  const free = useFreeCanvas((state) => state.free);
  const canChange = useAtomValue(o8CodeMap.change.permissionAtom(environmentId));
  const change = useAtomCommand(o8CodeMap.change, { label: "oper8 code map" });
  const { data, error } = useEnvironmentQuery(
    o8CodeMap.live({ environmentId, input: { projectId, path } }),
  );
  // The folder left stays in view until the next one is here.
  const [view, setView] = useState(data);
  if (data !== null && data !== view) setView(data);

  if (view === null)
    return error === null ? null : (
      <p role="alert" className="p-3 text-xs text-muted-foreground">
        <T>The map could not be opened.</T> {error}
      </p>
    );
  const beside = { beside: id, side: "right" } as const;
  const full = () => toastManager.add({ type: "error", title: gt`The workspace is full` });
  const openChat = (threadId: ThreadId) => {
    const key = scopedThreadKey(scopeThreadRef(environmentId, threadId));
    if (key === props.mainKey) {
      if (free) bringChatBack();
    } else if (!openChatHere(key, beside)) full();
  };
  const save = async (next: O8CodeMapChange) => {
    const result = await change({ environmentId, input: { projectId, change: next } });
    if (result._tag === "Success") return true;
    if (!isAtomCommandInterrupted(result)) {
      const failure = squashAtomCommandFailure(result);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Could not change the map`,
          description: thrownErrorMessage(failure, m) ?? String(failure),
        }),
      );
    }
    return false;
  };
  return (
    <CodeMap
      view={view}
      project={props.projectName}
      canChange={canChange}
      passZoom={free}
      onGo={(next) => setCardTool(id, { kind: "map", path: next })}
      onChange={save}
      onFiles={(part) => {
        // A family is several folders side by side, which the one above them lists.
        const file = part.endsWith("-*") ? part.slice(0, part.lastIndexOf("/") + 1) : part;
        const tool = { kind: "files", path: file.replace(/\/$/, "") || null } as const;
        if (openCard(threadRef, tool, beside) === null) full();
      }}
      onChat={openChat}
      onNewChat={async ({ kind, path: part }) => {
        const about = kind === "family" ? `\`${part}\`` : serializeComposerFileLink(part);
        const opened = await startThread(scopeProjectRef(environmentId, projectId), {
          prompt: gt`About ${{ part: about }}: `,
        });
        if (opened && useFreeCanvas.getState().free) bringChatBack();
      }}
      renderChats={(part) => (
        <ChatRows
          environmentId={environmentId}
          input={{ projectId, path: part }}
          onChat={openChat}
        />
      )}
    />
  );
}

/** The chats that changed a part, looked up when someone asks for them. */
function ChatRows(props: {
  readonly environmentId: ScopedThreadRef["environmentId"];
  readonly input: O8CodeMapInput;
  readonly onChat: (threadId: ThreadId) => void;
}) {
  const { environmentId, input } = props;
  const gt = useGT();
  const messages = useMessages();
  const { data, error } = useEnvironmentQuery(o8CodeMap.chats({ environmentId, input }));
  if (data === null || data.chats.length === 0)
    return (
      <p role="status" className="px-2 py-1.5 text-sm text-muted-foreground">
        {error ??
          (data === null ? <T>Looking for its chats…</T> : <T>No chat has changed this yet.</T>)}
      </p>
    );
  return data.chats.map(({ threadId, title, at }) => (
    <MenuItem key={threadId} onClick={() => props.onChat(threadId)}>
      <MenuItemLabel dir={textDirection(title)}>
        {title.trim() || gt`Untitled thread`}
      </MenuItemLabel>
      <MenuItemDetail>{formatRelativeTimeLabel(at, messages)}</MenuItemDetail>
    </MenuItem>
  ));
}
