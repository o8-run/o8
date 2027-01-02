import { SnapShotKeyChord } from "@oper8/contracts/settings";
import * as Schema from "effect/Schema";

import { useLocalStorage } from "../../hooks/useLocalStorage";
import { isMacPlatform } from "../../lib/utils";

const DrawTalkSettings = Schema.Struct({
  enabled: Schema.Boolean,
  shortcut: SnapShotKeyChord,
  /** Absent in settings saved before the screen could be recorded. */
  recordShortcut: Schema.optionalKey(SnapShotKeyChord),
  sendAtOnce: Schema.Boolean,
  speakAnswer: Schema.Boolean,
});

const DEFAULTS: typeof DrawTalkSettings.Type = {
  enabled: true,
  shortcut: {
    key: "d",
    metaKey: false,
    ctrlKey: true,
    altKey: true,
    shiftKey: false,
    modKey: false,
  },
  sendAtOnce: false,
  speakAnswer: true,
};

export const DEFAULT_RECORD_SHORTCUT: SnapShotKeyChord = { ...DEFAULTS.shortcut, key: "r" };

export const useDrawTalkSettings = () =>
  useLocalStorage("o8:draw-talk", DEFAULTS, DrawTalkSettings);

/** Drawing on the screen needs the macOS app; everywhere else the feature does not show. */
export const drawTalkBridge = () =>
  typeof window !== "undefined" && isMacPlatform(navigator.platform)
    ? window.desktopBridge?.o8DrawTalk
    : undefined;
