import type { EnvironmentId, ProjectId, ThreadId } from "@oper8/contracts/baseSchemas";
import type { ModelSelection } from "@oper8/contracts/modelSelection";
import type { O8Job } from "@oper8/contracts/o8JobLine";
import { pickModelSelection } from "@oper8/shared/model";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { useEnvironmentSettings } from "../../hooks/useSettings";
import { getCustomModelOptionsByInstance } from "../../modelSelection";
import { NO_PROVIDER_MODEL_SELECTION, providerInstanceEntriesFor } from "../../providerInstances";
import { useEnvironmentProviders } from "../../state/environments";
import { useProjects } from "../../state/entities";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { SETTINGS_PICKER_TRIGGER_CLASSNAME } from "../settings/settingsLayout";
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
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Textarea } from "../ui/textarea";
import { useLineCommands } from "./useLineCommands";

interface JobFormProps {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  /** A waiting job to change. Without one, the window adds a job. */
  readonly job?: O8Job;
  /** The open chat to wait for. */
  readonly after?: ThreadId;
  readonly task?: string;
  readonly onSaved?: () => void;
}

function JobModel(props: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly model: ModelSelection | null;
  readonly onChange: (model: ModelSelection | null) => void;
}) {
  const { environmentId, projectId, model } = props;
  const gt = useGT();
  const settings = useEnvironmentSettings(environmentId);
  const providers = useEnvironmentProviders().get(environmentId) ?? [];
  const entries = providerInstanceEntriesFor(providers, settings, projectId);
  const first = entries.find((entry) => entry.enabled && entry.installed);
  const shown =
    model ??
    (first === undefined
      ? NO_PROVIDER_MODEL_SELECTION
      : { instanceId: first.instanceId, model: first.models[0]?.slug ?? "" });
  return (
    <div className="flex items-center gap-1">
      <ProviderModelPicker
        environmentId={environmentId}
        activeInstanceId={shown.instanceId}
        model={shown.model}
        lockedProvider={null}
        instanceEntries={entries}
        modelOptionsByInstance={getCustomModelOptionsByInstance(
          settings,
          providers,
          shown.instanceId,
          shown.model,
        )}
        isComposerOwned={false}
        disabled={entries.length === 0}
        triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
        triggerAriaLabel={gt`Model`}
        {...(model === null ? { triggerLabel: gt`Usual model` } : {})}
        onInstanceModelChange={(instanceId, slug) =>
          props.onChange(pickModelSelection(model, instanceId, slug))
        }
      />
      {model === null ? null : (
        <Button size="compact" variant="ghost-muted" onClick={() => props.onChange(null)}>
          {gt`Use the usual model`}
        </Button>
      )}
    </div>
  );
}

function JobForm(props: JobFormProps & { readonly onClose: () => void }) {
  const { job, after } = props;
  const gt = useGT();
  const projects = useProjects();
  const [target, setTarget] = useState({
    environmentId: props.environmentId,
    projectId: props.projectId,
  });
  const [task, setTask] = useState(job?.task ?? props.task ?? "");
  const [model, setModel] = useState(job?.model ?? null);
  const [saving, setSaving] = useState(false);
  const line = useLineCommands(target.environmentId);
  const ready = task.trim() !== "" && !saving && line.allowed;
  const project = projects.find(
    ({ id, environmentId }) => id === target.projectId && environmentId === target.environmentId,
  );
  const canPickProject = job === undefined && after === undefined && projects.length > 1;

  const save = async () => {
    if (!ready) return;
    setSaving(true);
    const { projectId } = target;
    const saved = await (job === undefined
      ? line.add({
          projectId,
          jobs: [{ task: task.trim(), model }],
          ...(after === undefined ? {} : { after: { threadId: after } }),
        })
      : line.change({ projectId, jobId: job.id, task: task.trim(), model }));
    setSaving(false);
    if (!saved) return;
    props.onSaved?.();
    props.onClose();
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {job === undefined
            ? after === undefined
              ? gt`Add to the line`
              : gt`Start after this merges`
            : gt`Edit job`}
        </DialogTitle>
        <DialogDescription>
          {after === undefined
            ? gt`Jobs run one after another. Each starts in a new chat, from the newest code, once the one before it has merged.`
            : gt`This starts in a new chat, from the newest code, once this chat's pull request has merged.`}
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <div className="flex flex-col gap-3">
          <Textarea
            autoFocus
            aria-label={gt`What to do`}
            placeholder={gt`What should it do?`}
            rows={5}
            value={task}
            onChange={(event) => setTask(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey)) return;
              event.preventDefault();
              void save();
            }}
          />
          <div className="flex flex-wrap items-center gap-2">
            {canPickProject ? (
              <div className="w-44">
                <Select
                  value={`${target.environmentId}:${target.projectId}`}
                  onValueChange={(value) => {
                    const picked = projects.find(
                      ({ id, environmentId }) => `${environmentId}:${id}` === value,
                    );
                    if (picked === undefined) return;
                    setTarget({ environmentId: picked.environmentId, projectId: picked.id });
                    if (picked.environmentId !== target.environmentId) setModel(null);
                  }}
                >
                  <SelectTrigger size="sm" aria-label={gt`Project`}>
                    <SelectValue>{project?.title ?? ""}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    {projects.map(({ id, environmentId, title }) => (
                      <SelectItem key={`${environmentId}:${id}`} value={`${environmentId}:${id}`}>
                        {title}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </div>
            ) : null}
            <JobModel {...target} model={model} onChange={setModel} />
          </div>
        </div>
      </DialogPanel>
      <DialogFooter variant="bare">
        <Button size="sm" variant="outline" onClick={props.onClose}>
          <T>Cancel</T>
        </Button>
        <Button size="sm" disabled={!ready} onClick={() => void save()}>
          {job === undefined ? gt`Add to the line` : gt`Save`}
        </Button>
      </DialogFooter>
    </>
  );
}

/** Adds a job to a project's line, or changes one that has not started. */
export function JobDialog(
  props: JobFormProps & {
    readonly open: boolean;
    readonly onOpenChange: (open: boolean) => void;
  },
) {
  const { open, onOpenChange, ...form } = props;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <JobForm {...form} onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}
