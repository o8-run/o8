import { thrownErrorMessage } from "@oper8/client-runtime/errors";
import { isAtomCommandInterrupted } from "@oper8/client-runtime/state/runtime";
import { useGT, useMessages } from "gt-react";

import { defineO8WebFeature } from "../../o8/webFeature";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { o8Ask } from "../../state/o8Ask";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsRow, SettingsSection } from "../settings/settingsLayout";
import { Switch } from "../ui/switch";
import { toastManager } from "../ui/toast";

function AskSettingsSection() {
  const gt = useGT();
  const m = useMessages();
  const environmentId = usePrimaryEnvironmentId();
  const state = useEnvironmentQuery(
    environmentId === null ? null : o8Ask.live({ environmentId, input: { recent: true } }),
    m,
  );
  const setOnlyFinal = useAtomCommand(o8Ask.setOnlyFinal, { label: "oper8 asks" });
  if (environmentId === null) return null;

  const save = async (onlyFinal: boolean) => {
    const result = await setOnlyFinal({ environmentId, input: { onlyFinal } });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      toastManager.add({
        type: "error",
        title: gt`Could not change what agents ask`,
        description: thrownErrorMessage(result.cause, m),
      });
    }
  };

  return (
    <SettingsSection id="asks" title={gt`Asking you`}>
      <SettingsRow
        title={gt`Only ask when it can't be undone`}
        description={gt`Agents carry on without your yes. Bigger steps show under Done for you, with Undo. You are still asked about money, access, messages, posts and merges in locked projects.`}
        control={
          <Switch
            aria-label={gt`Only ask when it can't be undone`}
            checked={state.data?.onlyFinal ?? false}
            disabled={state.data?.onlyFinal === undefined}
            onCheckedChange={(checked) => void save(Boolean(checked))}
          />
        }
      />
    </SettingsSection>
  );
}

export const O8AskWebFeature = defineO8WebFeature({
  id: "o8.ask",
  settingsSection: AskSettingsSection,
});
