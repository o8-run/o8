import { thrownErrorMessage } from "@oper8/client-runtime/errors";
import { isAtomCommandInterrupted } from "@oper8/client-runtime/state/runtime";
import type { EnvironmentId } from "@oper8/contracts/baseSchemas";
import { useGT, useMessages } from "gt-react";

import { o8SetAside } from "../../state/o8SetAside";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { SavedSwitch } from "../o8/SavedSwitch";
import { SettingsRow } from "../settings/settingsLayout";
import { toastManager } from "../ui/toast";

export function SetAsideRow({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const m = useMessages();
  const state = useEnvironmentQuery(o8SetAside.live({ environmentId, input: {} }), m);
  const setOn = useAtomCommand(o8SetAside.setOn, {
    label: "oper8 keep going past a question",
    reportFailure: false,
  });

  const save = async (on: boolean) => {
    const result = await setOn({ environmentId, input: { on } });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      toastManager.add({
        type: "error",
        title: gt`Could not change this`,
        description: thrownErrorMessage(result.cause, m),
      });
    }
  };

  return (
    <SettingsRow
      title={gt`Keep going past a question`}
      description={gt`When messages wait behind a question and you don't answer for two minutes, the agent leaves that part and starts the next message. The question stays in the chat until you answer or drop it. A request for permission is never answered with yes.`}
      control={
        <SavedSwitch
          saved={state}
          read={(data) => data.on}
          label={gt`Keep going past a question`}
          onChange={(checked) => void save(checked)}
        />
      }
    />
  );
}
