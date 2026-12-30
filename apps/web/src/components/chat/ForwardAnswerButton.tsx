import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef, scopeThreadRef } from "@oper8/client-runtime/environment";
import { forwardTargets } from "@oper8/client-runtime/forward-targets";
import { selectProjectGroupingSettings } from "@oper8/client-runtime/state/project-grouping";
import { appThreadOpens } from "@oper8/client-runtime/state/thread-search";
import type { MessageId, TurnItemId } from "@oper8/contracts/baseSchemas";
import { AuthOrchestrationOperateScope } from "@oper8/contracts/auth";
import type { ScopedThreadRef } from "@oper8/contracts/environment";
import {
  forwardedAnswerRecord,
  withForwardedAnswer,
} from "@oper8/shared/composerContextReferences";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { ForwardIcon, MessageSquareIcon, MessageSquarePlusIcon } from "lucide-react";
import { useState } from "react";

import { type DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import { useClientSettings } from "~/hooks/useSettings";
import { readThreadShell, useProjects } from "~/state/entities";
import { useConnectedEnvironmentIds, useEnvironmentIdentities } from "~/state/environments";
import { useThreadSearch } from "~/state/queries";
import { readEnvironmentScope } from "~/state/session";
import { environmentThreadShells } from "~/state/threads";
import { textDirection } from "~/textDirection";
import { revealThreadPopout } from "~/threadPopoutStore";
import { buildThreadRouteParams } from "~/threadRoutes";
import { Button } from "../ui/button";
import { Command, CommandInput, CommandItem, CommandList } from "../ui/command";
import { PickerRowContent } from "../ui/picker-row-content";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { toastManager } from "../ui/toast";

/** The list and the new chat under it show without scrolling. */
const MOST_CHATS = 8;

interface ForwardAnswerProps {
  readonly source: ScopedThreadRef;
  readonly messageId: MessageId;
  readonly itemId: TurnItemId;
  readonly text: string;
}

/** Idea: super.engineering's forward button. */
export function ForwardAnswerButton(props: ForwardAnswerProps) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <SharedTooltipTrigger
        render={
          <PopoverTrigger
            render={
              <Button
                type="button"
                size="xs"
                variant="ghost-muted"
                aria-label={gt`Forward to another chat`}
              />
            }
          />
        }
        label={<T>Forward to another chat</T>}
      >
        <ForwardIcon className="size-3" />
      </SharedTooltipTrigger>
      <PopoverPopup
        align="start"
        padding="none"
        width="md"
        aria-label={gt`Forward to another chat`}
      >
        <ForwardPicker {...props} onClose={() => setOpen(false)} />
      </PopoverPopup>
    </Popover>
  );
}

function ForwardPicker(props: ForwardAnswerProps & { readonly onClose: () => void }) {
  const { source } = props;
  const gt = useGT();
  const navigate = useNavigate();
  const startNewThread = useNewThreadHandler();
  const [query, setQuery] = useState("");
  const threads = useAtomValue(environmentThreadShells.visibleThreadShellsAtom);
  const projects = useProjects();
  const grouping = useClientSettings(selectProjectGroupingSettings);
  const machines = useEnvironmentIdentities();
  const connected = useConnectedEnvironmentIds().filter((environmentId) =>
    readEnvironmentScope(environmentId, AuthOrchestrationOperateScope),
  );
  // Brings in older settled threads whose title matches, which the shells may leave out.
  const search = useThreadSearch(connected, query, { titlesOnly: true });
  const targets = forwardTargets({
    threads,
    source,
    connected,
    query,
    projects,
    grouping,
    threadOpens: appThreadOpens,
  }).slice(0, MOST_CHATS);
  const machineOf = ({ environmentId }: ScopedThreadRef | { environmentId: string }) =>
    environmentId === source.environmentId
      ? undefined
      : machines.find((machine) => machine.environmentId === environmentId)?.label;

  const forwardTo = (target: ScopedThreadRef | DraftId) => {
    const title = readThreadShell(source)?.title.trim() || gt`Untitled thread`;
    const record = forwardedAnswerRecord({
      source,
      title,
      label: gt`Forwarded from ${{ title }}`,
      messageId: props.messageId,
      itemId: props.itemId,
      text: props.text,
    });
    const drafts = useComposerDraftStore.getState();
    drafts.addThreadContexts(target, [record], { appendReference: false });
    drafts.setPrompt(
      target,
      withForwardedAnswer(drafts.getComposerDraft(target)?.prompt ?? "", record),
    );
  };
  const openChat = (target: ScopedThreadRef) => {
    props.onClose();
    forwardTo(target);
    if (revealThreadPopout(target)) return;
    void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(target) });
  };
  const project = readThreadShell(source)?.projectId;
  const openNewChat = async () => {
    if (!project) return;
    props.onClose();
    const opened = await startNewThread(scopeProjectRef(source.environmentId, project));
    if (opened) forwardTo(opened.draftId);
    else toastManager.add({ type: "error", title: gt`Could not start the chat` });
  };

  return (
    <Command
      mode="none"
      value={query}
      onValueChange={setQuery}
      aria-label={gt`Forward to another chat`}
    >
      <CommandInput placeholder={gt`Forward to…`} />
      {targets.length === 0 && query.trim() !== "" ? (
        <p role="status" className="px-4 pt-1 pb-3 text-xs text-muted-foreground">
          {search.isPending ? gt`Searching…` : gt`No chat matches.`}
        </p>
      ) : null}
      <CommandList className="max-h-96 overflow-y-auto">
        {targets.map(({ thread, projectTitle }) => {
          const title = thread.title || gt`Untitled thread`;
          return (
            <CommandItem
              key={`${thread.environmentId}:${thread.id}`}
              value={`${thread.environmentId}:${thread.id}`}
              onClick={() => openChat(scopeThreadRef(thread.environmentId, thread.id))}
            >
              <PickerRowContent
                icon={<MessageSquareIcon className="size-4 text-muted-foreground" />}
                title={
                  <span className="truncate" dir={textDirection(title)}>
                    {title}
                  </span>
                }
              />
              <span className="max-w-32 shrink-0 truncate text-xs text-muted-foreground">
                {[projectTitle, machineOf(thread)].filter(Boolean).join(" · ")}
              </span>
            </CommandItem>
          );
        })}
        {project ? (
          <CommandItem value="new-chat" onClick={() => void openNewChat()}>
            <PickerRowContent
              icon={<MessageSquarePlusIcon className="size-4 text-muted-foreground" />}
              title={<span className="truncate">{gt`New chat in this project`}</span>}
            />
          </CommandItem>
        ) : null}
      </CommandList>
    </Command>
  );
}
