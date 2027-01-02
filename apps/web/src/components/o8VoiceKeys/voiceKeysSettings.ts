import { O8VoiceKeysConfig } from "@oper8/contracts/o8VoiceKeys";

import { useLocalStorage } from "../../hooks/useLocalStorage";
import { isMacPlatform } from "../../lib/utils";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { o8Symon } from "../../state/o8Symon";
import { useEnvironmentQuery } from "../../state/query";

const DEFAULTS: O8VoiceKeysConfig = { symon: true, dictate: true, read: true };

export const useVoiceKeysSettings = () =>
  useLocalStorage("o8:voice-keys", DEFAULTS, O8VoiceKeysConfig);

/** Keys that work in every app need the macOS app, and a computer where Symon lives. */
export function useVoiceKeysBridge() {
  const environmentId = usePrimaryEnvironmentId();
  const hasSymon =
    useEnvironmentQuery(environmentId === null ? null : o8Symon.live({ environmentId, input: {} }))
      .data !== null;
  return hasSymon && isMacPlatform(navigator.platform)
    ? window.desktopBridge?.o8VoiceKeys
    : undefined;
}
