import { thrownErrorMessage } from "@oper8/client-runtime/errors";
import { isAtomCommandInterrupted } from "@oper8/client-runtime/state/runtime";
import { useGT, useMessages } from "gt-react";

import { defineO8WebFeature } from "../../o8/webFeature";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { o8ReplyStyle } from "../../state/o8ReplyStyle";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsRow, SettingsSection } from "../settings/settingsLayout";
import { Switch } from "../ui/switch";
import { toastManager } from "../ui/toast";

function O8ReplyStyleSettingsSection() {
  const gt = useGT();
  const m = useMessages();
  const environmentId = usePrimaryEnvironmentId();
  const state = useEnvironmentQuery(
    environmentId === null ? null : o8ReplyStyle.live({ environmentId, input: {} }),
    m,
  );
  const update = useAtomCommand(o8ReplyStyle.update, { label: "oper8 reply style" });
  if (environmentId === null) return null;

  const save = async (enabled: boolean) => {
    const result = await update({ environmentId, input: { enabled } });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      toastManager.add({
        type: "error",
        title: gt`Could not change the reply style`,
        description: thrownErrorMessage(result.cause, m),
      });
    }
  };

  return (
    <SettingsSection id="reply-style" title={gt`Replies`}>
      <SettingsRow
        title={gt`Short, action-first replies`}
        description={gt`Every agent leads with the result or next step, keeps lists short, checks before it says done, and says what comes next. Agent-to-agent threads keep full detail.`}
        control={
          <Switch
            aria-label={gt`Short, action-first replies`}
            checked={state.data?.enabled ?? false}
            disabled={state.data === undefined}
            onCheckedChange={(checked) => void save(Boolean(checked))}
          />
        }
      />
    </SettingsSection>
  );
}

export const O8ReplyStyleWebFeature = defineO8WebFeature({
  id: "o8.reply-style",
  settingsSection: O8ReplyStyleSettingsSection,
});
