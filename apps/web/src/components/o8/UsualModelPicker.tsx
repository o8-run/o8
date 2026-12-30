import type { EnvironmentId, ProjectId } from "@oper8/contracts/baseSchemas";
import type { ModelSelection } from "@oper8/contracts/modelSelection";
import { pickModelSelection } from "@oper8/shared/model";
import { useGT } from "gt-react";

import { useEnvironmentSettings } from "../../hooks/useSettings";
import { getCustomModelOptionsByInstance } from "../../modelSelection";
import { NO_PROVIDER_MODEL_SELECTION, providerInstanceEntriesFor } from "../../providerInstances";
import { useEnvironmentProviders } from "../../state/environments";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { SETTINGS_PICKER_TRIGGER_CLASSNAME } from "../settings/settingsLayout";
import { Button } from "../ui/button";

/** Picks a model, or none: then the project's usual one is used. */
export function UsualModelPicker(props: {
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
        settingLabel={gt`Model`}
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
