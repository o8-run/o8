import type { SymonCallEars } from "@oper8/client-runtime/voice-input";
import * as Option from "effect/Option";

import { useStableCallback } from "../../hooks/useStableCallback";
import { useVoiceTranscriptionDestination } from "../../speech/useEnvironmentSpeechInput";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { o8Symon } from "../../state/o8Symon";
import { useEnvironmentQuery } from "../../state/query";
import { usePreparedConnection } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { useShowMainApp } from "../sidebar/mainAppLocation";
import { startSymonCall } from "./symonCall";

/** Calls Symon with the voice from Settings, or with his free voice while a key is held. */
export function useCallSymon() {
  const environmentId = usePrimaryEnvironmentId();
  const prepared = Option.getOrNull(usePreparedConnection(environmentId));
  const voice = useEnvironmentQuery(
    environmentId === null ? null : o8Symon.live({ environmentId, input: {} }),
  ).data?.voice;
  const markRead = useAtomCommand(o8Symon.markRead, { label: "Symon read", reportFailure: false });
  const destination = useVoiceTranscriptionDestination();
  const showCanvas = useShowMainApp();
  return useStableCallback((byKey?: { readonly ears: SymonCallEars | null }) => {
    if (!prepared || environmentId === null) return;
    startSymonCall({
      prepared,
      voice: byKey ? "kokoro" : (voice ?? "live"),
      destination,
      showCanvas,
      onRead: (seq) => void markRead({ environmentId, input: { seq } }),
      byKey,
    });
  });
}
