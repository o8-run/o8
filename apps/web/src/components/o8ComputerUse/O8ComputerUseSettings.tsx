import { thrownErrorMessage } from "@oper8/client-runtime/errors";
import { isAtomCommandInterrupted } from "@oper8/client-runtime/state/runtime";
import type { O8ComputerUseUpdateInput } from "@oper8/contracts/o8ComputerUse";
import { useGT, useMessages } from "gt-react";

import { defineO8WebFeature } from "../../o8/webFeature";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { o8ComputerUse } from "../../state/o8ComputerUse";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { SavedSwitch } from "../o8/SavedSwitch";
import { SettingsRow, SettingsSection } from "../settings/settingsLayout";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";

function O8ComputerUseSettingsSection() {
  const gt = useGT();
  const m = useMessages();
  const environmentId = usePrimaryEnvironmentId();
  const snapshotResult = useEnvironmentQuery(
    environmentId !== null ? o8ComputerUse.live({ environmentId, input: {} }) : null,
    m,
  );
  const updateSettings = useAtomCommand(o8ComputerUse.updateSettings, {
    label: "oper8 computer use settings",
  });
  const launchChrome = useAtomCommand(o8ComputerUse.launchChrome, { label: "oper8 launch chrome" });
  const stopChrome = useAtomCommand(o8ComputerUse.stopChrome, { label: "oper8 stop chrome" });

  if (environmentId === null) return null;
  const snapshot = snapshotResult.data;
  const enabled = snapshot?.settings.enabled ?? false;

  const save = async (patch: O8ComputerUseUpdateInput) => {
    const result = await updateSettings({ environmentId, input: patch });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      toastManager.add({
        type: "error",
        title: gt`Could not update computer use settings`,
        description: thrownErrorMessage(result.cause),
      });
    }
  };

  const toggleChrome = async () => {
    const result = snapshot?.chromeRunning
      ? await stopChrome({ environmentId, input: {} })
      : await launchChrome({ environmentId, input: {} });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      toastManager.add({
        type: "error",
        title: snapshot?.chromeRunning ? gt`Could not stop Chrome` : gt`Could not open Chrome`,
        description: thrownErrorMessage(result.cause),
      });
    }
  };

  return (
    <SettingsSection
      id="computer-use"
      title={gt`Computer use`}
      description={gt`Lets agents use the apps on this computer. Password and sign-in apps are always blocked.`}
    >
      <SettingsRow
        title={gt`Use apps on this computer`}
        description={
          snapshot && !snapshot.resolvedBinaryPath
            ? gt`Needs open-computer-use, which is not installed.`
            : gt`Agents can read, click and type in open apps.`
        }
        control={
          <SavedSwitch
            saved={snapshotResult}
            read={(data) => data.settings.enabled}
            label={gt`Use apps on this computer`}
            onChange={(checked) => void save({ enabled: checked })}
          />
        }
      />
      <SettingsRow
        title={gt`Click anywhere on screen`}
        description={gt`Off, agents only use buttons and fields an app names. On, they can also click a spot by its position.`}
        control={
          <SavedSwitch
            saved={snapshotResult}
            read={(data) => data.settings.allowCoordinateFallback}
            label={gt`Click anywhere on screen`}
            disabled={!enabled}
            onChange={(checked) => void save({ allowCoordinateFallback: checked })}
          />
        }
      />
      <SettingsRow
        title={gt`Chrome for agents`}
        description={
          snapshot && !snapshot.resolvedChromePath
            ? gt`Needs Chrome, Brave or Edge, and none is installed.`
            : gt`A separate Chrome profile for sites that do not work in the built-in browser.`
        }
        status={snapshot?.chromeRunning ? gt`Running` : null}
        control={
          <Button
            size="sm"
            variant="outline"
            disabled={!snapshot?.resolvedChromePath}
            onClick={() => void toggleChrome()}
          >
            {snapshot?.chromeRunning ? gt`Stop Chrome` : gt`Open Chrome`}
          </Button>
        }
      />
    </SettingsSection>
  );
}

export const O8ComputerUseWebFeature = defineO8WebFeature({
  id: "o8.computer-use",
  settings: { page: "/settings/tools", section: O8ComputerUseSettingsSection },
});
