import { thrownErrorMessage } from "@oper8/client-runtime/errors";
import { isAtomCommandInterrupted } from "@oper8/client-runtime/state/runtime";
import type { O8SymonVoice } from "@oper8/contracts/o8Symon";
import { useGT, useLocale, useMessages } from "gt-react";

import { SymonCallPill } from "./SymonCallPill";
import { withSymon } from "./hasSymon";
import { SymonSidebarRow } from "./SymonSidebarRow";
import { defineO8WebFeature } from "../../o8/webFeature";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { o8Symon } from "../../state/o8Symon";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsRow, SettingsSection } from "../settings/settingsLayout";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Skeleton } from "../ui/skeleton";
import { toastManager } from "../ui/toast";

function SymonVoiceSettingsSection() {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const environmentId = usePrimaryEnvironmentId();
  const { data: state, error } = useEnvironmentQuery(
    environmentId === null ? null : o8Symon.live({ environmentId, input: {} }),
    m,
  );
  const setVoice = useAtomCommand(o8Symon.setVoice, { label: "Symon's voice" });
  if (environmentId === null) return null;
  if (state === null && error !== null) {
    return (
      <SettingsSection id="symon" title={gt`Calls`}>
        <SettingsRow title={gt`Symon can't be reached on this computer right now`} />
      </SettingsSection>
    );
  }
  // First in the page, so its place is kept until the server says how he sounds.
  if (state === null) {
    return (
      <SettingsSection id="symon" title={gt`Calls`}>
        <SettingsRow
          title={gt`Symon's voice on calls`}
          description={<Skeleton className="my-1 h-7 w-full max-w-md" />}
          control={<Skeleton shape="card" className="h-8 w-28 sm:h-7" />}
        />
      </SettingsSection>
    );
  }

  const save = async (voice: O8SymonVoice) => {
    const result = await setVoice({ environmentId, input: { voice } });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      toastManager.add({
        type: "error",
        title: gt`Could not change Symon's voice`,
        description: thrownErrorMessage(result.cause, m),
      });
    }
  };
  const names = { live: gt`GPT live`, kokoro: gt`Kokoro · free` };
  const when =
    state.liveSignInExpiresAt &&
    new Intl.DateTimeFormat(locale, {
      weekday: "short",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    }).format(new Date(state.liveSignInExpiresAt));

  return (
    <SettingsSection id="symon" title={gt`Calls`}>
      <SettingsRow
        title={gt`Symon's voice on calls`}
        description={
          state.voice === "kokoro"
            ? gt`Kokoro runs on this computer and costs nothing. You take turns talking.`
            : when
              ? gt`GPT live lets you talk over him any time. It has no extra charge on your ChatGPT sign-in, which lasts until ${{ when }}. After that, calls go to Kokoro.`
              : gt`GPT live needs a ChatGPT sign-in or an OpenAI key on this computer. Without one, calls go to Kokoro.`
        }
        control={
          <Select
            value={state.voice}
            onValueChange={(voice) => {
              if (voice) void save(voice);
            }}
          >
            <SelectTrigger size="sm" aria-label={gt`Symon's voice on calls`}>
              <SelectValue>{names[state.voice]}</SelectValue>
            </SelectTrigger>
            <SelectPopup>
              <SelectItem value="live">{names.live}</SelectItem>
              <SelectItem value="kokoro">{names.kokoro}</SelectItem>
            </SelectPopup>
          </Select>
        }
      />
    </SettingsSection>
  );
}

export const SymonWebFeature = defineO8WebFeature({
  id: "o8.symon",
  sidebarSection: withSymon(SymonSidebarRow),
  settings: { page: "/settings/voice", section: withSymon(SymonVoiceSettingsSection) },
  host: SymonCallPill,
});
