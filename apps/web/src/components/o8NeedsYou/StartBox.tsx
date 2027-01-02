import { scopedProjectKey, scopeProjectRef } from "@oper8/client-runtime/environment";
import type { EnvironmentProject } from "@oper8/client-runtime/state/shell";
import { type AnyRouter, useRouter } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ArrowUpIcon } from "lucide-react";
import { type Ref, useState } from "react";

import type { DraftId } from "../../composerDraftStore";
import { pickHomeProject } from "../../homeDraft";
import { useNewThreadHandler } from "../../hooks/useHandleNewThread";
import { readNewThreadProjectRef } from "../../lib/newThreadProject";
import { useProjects, useVisibleThreadShells } from "../../state/entities";
import { useConnectedEnvironmentIds, usePrimaryEnvironment } from "../../state/environments";
import { resolveThreadRouteTarget } from "../../threadRoutes";
import { sortScopedProjectsForSidebar } from "../Sidebar.logic";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";

const OPENS_WITHIN_MS = 4000;
const COMPOSER = 'form[data-chat-composer-form="true"]';

/**
 * Presses Send in the new chat once its own message box holds the words, so its checks and
 * errors stay that box's. When it cannot send, the words are left there to send by hand.
 */
function sendOnceOpen(router: AnyRouter, draftId: DraftId, words: string) {
  const until = performance.now() + OPENS_WITHIN_MS;
  const look = () => {
    const open = resolveThreadRouteTarget(router.state.matches.at(-1)?.params ?? {});
    if (open?.kind !== "draft" || open.draftId !== draftId) return;
    // On the canvas other chats have a message box too.
    const form =
      document.querySelector<HTMLFormElement>(`[data-o8-pane="main"] ${COMPOSER}`) ??
      document.querySelector<HTMLFormElement>(COMPOSER);
    const [firstLine = ""] = words.split("\n");
    if (form?.querySelector("[contenteditable=true]")?.textContent.includes(firstLine)) {
      form.requestSubmit();
    } else if (performance.now() < until) requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
}

const keyOf = (project: EnvironmentProject) =>
  scopedProjectKey(scopeProjectRef(project.environmentId, project.id));

/** Starts a new chat from the start page, in the project worked in last. */
export function StartBox(props: { readonly boxRef: Ref<HTMLTextAreaElement> }) {
  const gt = useGT();
  const router = useRouter();
  const startChat = useNewThreadHandler();
  const threads = useVisibleThreadShells();
  const projects = sortScopedProjectsForSidebar(
    useProjects().filter((project) => project.archivedAt == null),
    threads,
    "updated_at",
  );
  const connectedEnvironmentIds = useConnectedEnvironmentIds();
  const primary = usePrimaryEnvironment();
  const [text, setText] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const project =
    projects.find((one) => keyOf(one) === picked) ??
    pickHomeProject({ projects, threads, connectedEnvironmentIds, primary });
  if (project === null) return null;

  const words = text.trim();
  const label = gt`What are we doing today?`;
  const start = async () => {
    if (words === "" || starting) return;
    setStarting(true);
    const ref = scopeProjectRef(project.environmentId, project.id);
    const opened = await startChat(picked === null ? readNewThreadProjectRef(ref) : ref, {
      prompt: words,
    }).catch(() => null);
    setStarting(false);
    if (opened === null) {
      toastManager.add({ type: "error", title: gt`Could not start the chat` });
      return;
    }
    sendOnceOpen(router, opened.draftId, words);
  };
  return (
    <form
      className="mx-auto w-full max-w-2xl px-4 pt-2 pb-4"
      onSubmit={(event) => {
        event.preventDefault();
        void start();
      }}
    >
      <div className="flex flex-col gap-1 rounded-2xl border border-border bg-popover/70 p-2 focus-within:border-ring">
        <Textarea
          ref={props.boxRef}
          unstyled
          rows={1}
          style={{ resize: "none" }}
          aria-label={label}
          placeholder={label}
          value={text}
          readOnly={starting}
          onChange={(event) => setText(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            void start();
          }}
        />
        <div className="flex items-center justify-between gap-2">
          <Select value={keyOf(project)} onValueChange={(key) => setPicked(key)}>
            <SelectTrigger
              variant="ghost"
              size="compact"
              className="max-w-64 min-w-0"
              aria-label={gt`Project for the new chat`}
            >
              <SelectValue>
                <span className="truncate" dir="auto">
                  {project.title}
                </span>
              </SelectValue>
            </SelectTrigger>
            <SelectPopup>
              {projects.map((one) => (
                <SelectItem key={keyOf(one)} value={keyOf(one)}>
                  {one.title}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
          <Button
            type="submit"
            size="icon-sm"
            aria-label={gt`Start the chat`}
            disabled={words === "" || starting}
          >
            <ArrowUpIcon className="size-4" />
          </Button>
        </div>
      </div>
    </form>
  );
}
