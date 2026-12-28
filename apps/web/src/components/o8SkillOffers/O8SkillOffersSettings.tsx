import { thrownErrorMessage } from "@oper8/client-runtime/errors";
import { isAtomCommandInterrupted } from "@oper8/client-runtime/state/runtime";
import { useGT, useMessages } from "gt-react";

import { defineO8WebFeature } from "../../o8/webFeature";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { o8SkillOffers } from "../../state/o8SkillOffers";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsRow, SettingsSection } from "../settings/settingsLayout";
import { Switch } from "../ui/switch";
import { toastManager } from "../ui/toast";

function O8SkillOffersSettingsSection() {
  const gt = useGT();
  const m = useMessages();
  const environmentId = usePrimaryEnvironmentId();
  const state = useEnvironmentQuery(
    environmentId === null ? null : o8SkillOffers.live({ environmentId, input: {} }),
    m,
  );
  const setEnabled = useAtomCommand(o8SkillOffers.setEnabled, { label: "oper8 skill offers" });
  if (environmentId === null) return null;

  const save = async (enabled: boolean) => {
    const result = await setEnabled({ environmentId, input: { enabled } });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      toastManager.add({
        type: "error",
        title: gt`Could not change skill offers`,
        description: thrownErrorMessage(result.cause, m),
      });
    }
  };

  return (
    <SettingsSection id="skill-offers" title={gt`Skills`}>
      <SettingsRow
        title={gt`Offer to save repeated requests`}
        description={gt`When you ask for the same job a third time in two weeks, the chat offers to save it as a skill. Your text model compares requests, a few short calls a day.`}
        control={
          <Switch
            aria-label={gt`Offer to save repeated requests`}
            checked={state.data?.enabled ?? false}
            disabled={state.data === undefined}
            onCheckedChange={(checked) => void save(Boolean(checked))}
          />
        }
      />
    </SettingsSection>
  );
}

export const O8SkillOffersWebFeature = defineO8WebFeature({
  id: "o8.skill-offers",
  settingsSection: O8SkillOffersSettingsSection,
});
