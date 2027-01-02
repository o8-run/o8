import { thrownErrorMessage } from "@oper8/client-runtime/errors";
import { isAtomCommandInterrupted } from "@oper8/client-runtime/state/runtime";
import { useGT, useMessages } from "gt-react";

import { defineO8WebFeature } from "../../o8/webFeature";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { o8Limits } from "../../state/o8Limits";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { SavedSwitch } from "../o8/SavedSwitch";
import { SettingsRow, SettingsSection } from "../settings/settingsLayout";
import { toastManager } from "../ui/toast";

function O8LimitsSettingsSection() {
  const gt = useGT();
  const m = useMessages();
  const environmentId = usePrimaryEnvironmentId();
  const state = useEnvironmentQuery(
    environmentId === null ? null : o8Limits.live({ environmentId, input: {} }),
    m,
  );
  const update = useAtomCommand(o8Limits.update, { label: "oper8 limits" });
  if (environmentId === null) return null;

  const save = async (enabled: boolean) => {
    const result = await update({ environmentId, input: { enabled } });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      toastManager.add({
        type: "error",
        title: gt`Could not save the setting`,
        description: thrownErrorMessage(result.cause, m),
      });
    }
  };

  return (
    <SettingsSection id="limits" title={gt`Plan limits`}>
      <SettingsRow
        title={gt`Agents know your limits`}
        description={gt`When you run low, agents pick smaller models for their helpers and hold heavy jobs until the reset. When plenty is left just before a reset, they do the heavy jobs then.`}
        control={
          <SavedSwitch
            saved={state}
            read={(data) => data.enabled}
            label={gt`Agents know your limits`}
            onChange={(checked) => void save(checked)}
          />
        }
      />
    </SettingsSection>
  );
}

export const O8LimitsWebFeature = defineO8WebFeature({
  id: "o8.limits",
  settings: { page: "/settings/chat", section: O8LimitsSettingsSection },
});
