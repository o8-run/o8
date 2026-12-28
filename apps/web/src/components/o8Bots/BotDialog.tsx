import { thrownErrorMessage } from "@oper8/client-runtime/errors";
import { isAtomCommandInterrupted } from "@oper8/client-runtime/state/runtime";
import type { EnvironmentId, ProjectId } from "@oper8/contracts/baseSchemas";
import {
  normalizeBotHandle,
  type O8Bot,
  type O8BotMemory,
  type O8BotMemoryMode,
} from "@oper8/contracts/o8Bots";
import { T, useGT } from "gt-react";
import { Trash2Icon } from "lucide-react";
import { useState } from "react";

import { o8Bots } from "../../state/o8Bots";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";

interface BotDialogProject {
  readonly id: ProjectId;
  readonly environmentId: EnvironmentId;
  readonly title: string;
}

export function BotDialog(props: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly environmentId: EnvironmentId;
  readonly projects: ReadonlyArray<BotDialogProject>;
  readonly bot: O8Bot | null;
  readonly memories: ReadonlyArray<O8BotMemory>;
  readonly onCreated?: (bot: O8Bot) => void;
}) {
  const gt = useGT();
  const createBot = useAtomCommand(o8Bots.create, { label: "oper8 create bot" });
  const updateBot = useAtomCommand(o8Bots.update, { label: "oper8 update bot" });
  const removeBot = useAtomCommand(o8Bots.remove, { label: "oper8 delete bot" });
  const upsertMemory = useAtomCommand(o8Bots.upsertMemory, { label: "oper8 save bot memory" });
  const deleteMemory = useAtomCommand(o8Bots.deleteMemory, { label: "oper8 delete bot memory" });

  const [name, setName] = useState(props.bot?.name ?? "");
  const [handle, setHandle] = useState(props.bot?.handle ?? "");
  const [projectId, setProjectId] = useState<ProjectId | "">(
    props.bot?.projectId ?? props.projects[0]?.id ?? "",
  );
  const [instructions, setInstructions] = useState(props.bot?.instructions ?? "");
  const [memoryMode, setMemoryMode] = useState<O8BotMemoryMode>(
    props.bot?.memoryMode ?? "managed_by_o8",
  );
  const [newFact, setNewFact] = useState("");
  const [saving, setSaving] = useState(false);

  const isEdit = props.bot !== null;

  const whileSaving = (work: () => Promise<void>) => {
    setSaving(true);
    void work().finally(() => setSaving(false));
  };

  async function save() {
    const trimmedName = name.trim();
    if (trimmedName.length === 0) return;
    if (props.bot !== null) {
      const result = await updateBot({
        environmentId: props.environmentId,
        input: {
          botId: props.bot.id,
          name: trimmedName,
          handle: handle.trim() ? normalizeBotHandle(handle) : normalizeBotHandle(trimmedName),
          instructions,
          memoryMode,
        },
      });
      if (result._tag === "Failure") {
        if (!isAtomCommandInterrupted(result)) {
          toastManager.add({
            type: "error",
            title: gt`Could not save bot`,
            description: thrownErrorMessage(result.cause),
          });
        }
        return;
      }
      props.onOpenChange(false);
    } else {
      const targetProject = projectId || props.projects[0]?.id;
      if (!targetProject) {
        toastManager.add({ type: "error", title: gt`Add a project before creating a bot.` });
        return;
      }
      const result = await createBot({
        environmentId: props.environmentId,
        input: {
          name: trimmedName,
          ...(handle.trim() ? { handle: normalizeBotHandle(handle) } : {}),
          instructions,
          projectId: targetProject,
          memoryMode,
        },
      });
      if (result._tag === "Failure") {
        if (!isAtomCommandInterrupted(result)) {
          toastManager.add({
            type: "error",
            title: gt`Could not create bot`,
            description: thrownErrorMessage(result.cause),
          });
        }
        return;
      }
      props.onOpenChange(false);
      props.onCreated?.(result.value);
    }
  }

  async function handleAddMemory() {
    if (props.bot === null || newFact.trim().length === 0) return;
    const result = await upsertMemory({
      environmentId: props.environmentId,
      input: { botId: props.bot.id, text: newFact.trim() },
    });
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        toastManager.add({
          type: "error",
          title: gt`Could not save memory`,
          description: thrownErrorMessage(result.cause),
        });
      }
      return;
    }
    setNewFact("");
  }

  async function handleDeleteMemory(id: string) {
    if (props.bot === null) return;
    const result = await deleteMemory({
      environmentId: props.environmentId,
      input: { botId: props.bot.id, id },
    });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      toastManager.add({
        type: "error",
        title: gt`Could not delete memory`,
        description: thrownErrorMessage(result.cause),
      });
    }
  }

  async function deleteBot() {
    if (props.bot === null) return;
    const result = await removeBot({
      environmentId: props.environmentId,
      input: { botId: props.bot.id },
    });
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        toastManager.add({
          type: "error",
          title: gt`Could not delete bot`,
          description: thrownErrorMessage(result.cause),
        });
      }
      return;
    }
    props.onOpenChange(false);
  }

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{isEdit ? gt`Bot settings` : gt`New bot`}</DialogTitle>
          <DialogDescription>
            {gt`One permanent local thread with its own memory. Mention @handle from any thread to pull this bot in.`}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1 text-xs">
                <span className="text-muted-foreground">
                  <T>Name</T>
                </span>
                <Input
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder={gt`Release Helper`}
                />
              </label>
              <label className="space-y-1 text-xs">
                <span className="text-muted-foreground">
                  <T>Handle</T>
                </span>
                <Input
                  value={handle}
                  onChange={(event) => setHandle(event.target.value)}
                  placeholder={normalizeBotHandle(name || "release-helper")}
                />
              </label>
            </div>

            {!isEdit && props.projects.length > 0 ? (
              <label className="block space-y-1 text-xs">
                <span className="text-muted-foreground">
                  <T>Project</T>
                </span>
                <select
                  className="flex h-8 w-full rounded-md border border-input bg-background px-2 text-xs text-foreground"
                  value={projectId}
                  onChange={(event) => setProjectId(event.target.value as ProjectId)}
                >
                  {props.projects.map((project) => (
                    <option key={project.id} value={project.id}>
                      {project.title}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}

            <label className="block space-y-1 text-xs">
              <span className="text-muted-foreground">
                <T>Instructions</T>
              </span>
              <Textarea
                rows={4}
                value={instructions}
                onChange={(event) => setInstructions(event.target.value)}
                placeholder={gt`What this bot owns, how it responds, and when it should spin off background runs.`}
              />
            </label>

            <label className="block space-y-1 text-xs">
              <span className="text-muted-foreground">
                <T>Who keeps memory</T>
              </span>
              <select
                className="flex h-8 w-full rounded-md border border-input bg-background px-2 text-xs text-foreground"
                value={memoryMode}
                onChange={(event) => setMemoryMode(event.target.value as O8BotMemoryMode)}
              >
                <option value="managed_by_o8">{gt`Managed by oper8 (200 facts, SQLite)`}</option>
                <option value="managed_by_agent">{gt`Managed by the agent (disable oper8 memory)`}</option>
              </select>
            </label>

            {isEdit && memoryMode === "managed_by_o8" ? (
              <div className="space-y-2 border-t border-border pt-3">
                <div className="text-xs font-medium text-foreground">
                  <T>Memory</T> ({props.memories.length})
                </div>
                <div className="flex gap-2">
                  <Input
                    value={newFact}
                    onChange={(event) => setNewFact(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        void handleAddMemory();
                      }
                    }}
                    placeholder={gt`Add a durable fact (locked from bot edits)`}
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => void handleAddMemory()}
                  >
                    <T>Add</T>
                  </Button>
                </div>
                {props.memories.length > 0 ? (
                  <ul className="max-h-40 space-y-1 overflow-y-auto text-xs">
                    {props.memories.map((memory) => (
                      <li
                        key={memory.id}
                        className="flex items-start justify-between gap-2 rounded-md border border-border px-2 py-1.5"
                      >
                        <div className="min-w-0 flex-1">
                          <span className="mr-1.5 text-3xs uppercase text-muted-foreground">
                            {memory.owner === "user" ? gt`user` : gt`bot`}
                          </span>
                          <span className="break-words text-foreground">{memory.text}</span>
                        </div>
                        <button
                          type="button"
                          aria-label={gt`Delete memory`}
                          className="shrink-0 text-muted-foreground hover:text-destructive"
                          onClick={() => void handleDeleteMemory(memory.id)}
                        >
                          <Trash2Icon className="size-3.5" />
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : null}
          </div>
        </DialogPanel>
        <DialogFooter>
          <div className="flex w-full items-center justify-between gap-2">
            {isEdit ? (
              <Button
                type="button"
                size="sm"
                variant="destructive-outline"
                disabled={saving}
                onClick={() => whileSaving(deleteBot)}
              >
                <T>Delete bot</T>
              </Button>
            ) : (
              <span />
            )}
            <div className="flex gap-2">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => props.onOpenChange(false)}
              >
                <T>Cancel</T>
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={saving || name.trim().length === 0}
                onClick={() => whileSaving(save)}
              >
                {isEdit ? gt`Save` : gt`Create bot`}
              </Button>
            </div>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
