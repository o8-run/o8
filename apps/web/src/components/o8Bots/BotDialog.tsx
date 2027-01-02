import { thrownErrorMessage } from "@oper8/client-runtime/errors";
import { o8BotFaceForJob, o8BotPickedFace } from "@oper8/client-runtime/o8-bot-face";
import { isAtomCommandInterrupted } from "@oper8/client-runtime/state/runtime";
import type { EnvironmentId, ProjectId } from "@oper8/contracts/baseSchemas";
import type { RuntimeMode } from "@oper8/contracts/providerPolicy";
import {
  normalizeBotHandle,
  type O8Bot,
  O8BotId,
  type O8BotMemoryMode,
} from "@oper8/contracts/o8Bots";
import { resolveProjectSettings } from "@oper8/shared/projectSettings";
import { scopeThreadRef } from "@oper8/client-runtime/environment";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { useEnvironmentSettings } from "../../hooks/useSettings";
import { o8Bots } from "../../state/o8Bots";
import { useThreadShell } from "../../state/entities";
import { useAtomCommand } from "../../state/use-atom-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import { UsualModelPicker } from "../o8/UsualModelPicker";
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
import { HoldButton } from "../ui/hold-button";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";
import { BotFacePicker } from "./BotFace";
import { BotPermissionSelect } from "./BotPermissionSelect";
import { useShownBotId } from "./useBots";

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
  readonly onCreated?: (bot: O8Bot) => void;
}) {
  const gt = useGT();
  const createBot = useAtomCommand(o8Bots.create, { label: "oper8 create bot" });
  const updateBot = useAtomCommand(o8Bots.update, { label: "oper8 update bot" });
  const removeBot = useAtomCommand(o8Bots.remove, { label: "oper8 delete bot" });
  const navigate = useNavigate();
  const shownBotId = useShownBotId();

  const [name, setName] = useState(props.bot?.name ?? "");
  const [handle, setHandle] = useState(props.bot?.handle ?? "");
  const [projectId, setProjectId] = useState<ProjectId | "">(
    props.bot?.projectId ?? props.projects[0]?.id ?? "",
  );
  const [about, setAbout] = useState(props.bot?.about ?? "");
  const [instructions, setInstructions] = useState(props.bot?.instructions ?? "");
  const [memoryMode, setMemoryMode] = useState<O8BotMemoryMode>(
    props.bot?.memoryMode ?? "managed_by_o8",
  );
  const [model, setModel] = useState(props.bot?.modelSelection ?? null);
  const chat = useThreadShell(
    props.bot === null
      ? null
      : { environmentId: props.environmentId, threadId: props.bot.threadId },
  );
  const [pickedPermission, setPickedPermission] = useState<RuntimeMode | null>(null);
  const [saving, setSaving] = useState(false);
  const pickedFace = props.bot && o8BotPickedFace(props.bot);
  const [face, setFace] = useState(pickedFace);
  // A server that sends no face can't keep one.
  const keepsFace = props.bot === null || props.bot.avatar.face !== undefined;

  const isEdit = props.bot !== null;
  const modelProject = props.bot?.projectId ?? projectId;
  const settings = useEnvironmentSettings(props.environmentId);
  // Its chat has the last word: the permission can be changed there too.
  const permission =
    pickedPermission ??
    chat?.runtimeMode ??
    props.bot?.runtimeMode ??
    resolveProjectSettings(settings, projectId || null).settings.defaultRuntimeMode;
  const memoryWords: Record<O8BotMemoryMode, string> = {
    managed_by_o8: gt`oper8, on its page`,
    managed_by_agent: gt`The agent itself`,
  };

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
          about: about.trim(),
          instructions,
          modelSelection: model,
          ...(pickedPermission === null ? {} : { runtimeMode: pickedPermission }),
          memoryMode,
          ...(face === pickedFace ? {} : { face }),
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
          about: about.trim(),
          instructions,
          projectId: targetProject,
          modelSelection: model,
          runtimeMode: permission,
          memoryMode,
          ...(face === null ? {} : { face }),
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
    // Its page is gone, but its chat is back in the list.
    if (shownBotId === props.bot.id) {
      void navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(scopeThreadRef(props.environmentId, props.bot.threadId)),
        replace: true,
      });
    }
  }

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{isEdit ? gt`Bot settings` : gt`New bot`}</DialogTitle>
          <DialogDescription>
            {gt`One chat of its own, with a memory that lasts. Type @ and its name in any chat to bring it in.`}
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
              <div className="space-y-1 text-xs">
                <span className="text-muted-foreground">
                  <T>Project</T>
                </span>
                <Select<ProjectId>
                  value={projectId || null}
                  onValueChange={(value) => setProjectId(value ?? "")}
                >
                  <SelectTrigger size="sm" aria-label={gt`Project`}>
                    <SelectValue>
                      {props.projects.find(({ id }) => id === projectId)?.title ?? ""}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    {props.projects.map(({ id, title }) => (
                      <SelectItem key={id} value={id}>
                        {title}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </div>
            ) : null}

            <label className="block space-y-1 text-xs">
              <span className="text-muted-foreground">
                <T>What it is for</T>
              </span>
              <Input
                value={about}
                maxLength={200}
                onChange={(event) => setAbout(event.target.value)}
                placeholder={gt`Writes the release notes every Friday.`}
              />
            </label>

            {keepsFace ? (
              <div className="space-y-1 text-xs">
                <div className="flex h-4 items-center justify-between gap-2 text-muted-foreground">
                  <T>Face</T>
                  {face === null ? null : (
                    <Button
                      size="xs"
                      variant="ghost-muted"
                      className="-me-2"
                      onClick={() => setFace(null)}
                    >
                      <T>Match its job</T>
                    </Button>
                  )}
                </div>
                <BotFacePicker
                  shown={
                    face ??
                    o8BotFaceForJob({ id: props.bot?.id ?? O8BotId.make("new"), name, about })
                  }
                  onPick={setFace}
                />
              </div>
            ) : null}

            <label className="block space-y-1 text-xs">
              <span className="text-muted-foreground">
                <T>Instructions</T>
              </span>
              <Textarea
                rows={4}
                value={instructions}
                onChange={(event) => setInstructions(event.target.value)}
                placeholder={gt`What it takes care of, how it should answer, and what it must never do.`}
              />
            </label>

            <div className="space-y-4">
              <div className="space-y-1 text-xs">
                <span className="text-muted-foreground">
                  <T>Model</T>
                </span>
                {modelProject === "" ? null : (
                  <UsualModelPicker
                    environmentId={props.environmentId}
                    projectId={modelProject}
                    model={model}
                    onChange={setModel}
                  />
                )}
              </div>
              <div className="space-y-1 text-xs">
                <span className="text-muted-foreground">
                  <T>What it may do</T>
                </span>
                <BotPermissionSelect
                  environmentId={props.environmentId}
                  value={permission}
                  onChange={setPickedPermission}
                />
              </div>
              <div className="space-y-1 text-xs">
                <span className="text-muted-foreground">
                  <T>Who keeps its memory</T>
                </span>
                <Select
                  value={memoryMode}
                  onValueChange={(value) => value !== null && setMemoryMode(value)}
                >
                  <SelectTrigger size="sm" aria-label={gt`Who keeps its memory`}>
                    <SelectValue>{memoryWords[memoryMode]}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    <SelectItem value="managed_by_o8">{memoryWords.managed_by_o8}</SelectItem>
                    <SelectItem value="managed_by_agent">{memoryWords.managed_by_agent}</SelectItem>
                  </SelectPopup>
                </Select>
              </div>
            </div>
          </div>
        </DialogPanel>
        <DialogFooter>
          <div className="flex w-full items-center justify-between gap-2">
            {isEdit ? (
              <HoldButton
                size="sm"
                variant="destructive-outline"
                label={gt`Hold to delete`}
                question={gt`Delete ${{ name: props.bot?.name ?? "" }}? What it remembers goes with it and its schedule stops. Its chat stays.`}
                disabled={saving}
                onHeld={() => whileSaving(deleteBot)}
              />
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
