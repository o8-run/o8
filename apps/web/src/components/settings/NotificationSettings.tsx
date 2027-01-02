import { DEFAULT_CLIENT_SETTINGS, NotificationSound } from "@oper8/contracts/settings";
import { T, useGT, useMessages, Var } from "gt-react";
import { PlayIcon } from "lucide-react";

import { NOTIFICATION_SOUNDS, previewNotificationSound } from "../../lib/notificationSounds";
import { hasNotificationSound, NOTIFICATION_MODE_LABELS } from "../../threadNotifications";
import { Menu, MenuItem, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "../ui/menu";
import {
  Select,
  SelectButton,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../ui/select";
import { SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { useNotificationMode } from "./useNotificationMode";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";

export function NotificationSettings() {
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const m = useMessages();
  const { mode, setMode, requesting, permissionMessage } = useNotificationMode();

  return (
    <SettingsRow
      {...searchableSetting("thread-notifications")}
      description={
        permissionMessage ??
        gt`System alerts when a thread finishes, fails, or needs input or approval. Applies to this device while oper8 is open.`
      }
      control={
        <Select
          value={mode}
          disabled={requesting}
          onValueChange={async (value) => {
            if (
              value !== "off" &&
              value !== "notifications" &&
              value !== "sound" &&
              value !== "notifications-and-sound"
            )
              return;
            await setMode(value);
          }}
        >
          <SelectTrigger size="sm" className="w-full sm:w-56" aria-label={gt`Thread notifications`}>
            <SelectValue>{m(NOTIFICATION_MODE_LABELS[mode])}</SelectValue>
          </SelectTrigger>
          <SelectPopup align="end" alignItemWithTrigger={false}>
            {Object.entries(NOTIFICATION_MODE_LABELS).map(([value, label]) => (
              <SelectItem key={value} hideIndicator value={value}>
                {m(label)}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      }
    />
  );
}

export function NotificationSoundSettings() {
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const m = useMessages();
  const mode = useScopedSettings((settings) => settings.notificationMode);
  const selected = useScopedSettings((settings) => settings.notificationSound);
  const updateSettings = useUpdateScopedSettings();
  const name = (sound: NotificationSound) => {
    const label = m(NOTIFICATION_SOUNDS[sound].label);
    return sound === DEFAULT_CLIENT_SETTINGS.notificationSound ? (
      <T>
        <Var>{label}</Var> <span className="text-muted-foreground">(Default)</span>
      </T>
    ) : (
      label
    );
  };

  return (
    <SettingsRow
      {...searchableSetting("notification-sound")}
      description={gt`Played when a thread finishes, with a second one when it needs you.`}
      control={
        <Menu>
          <MenuTrigger
            aria-label={gt`Notification sound: ${{ sound: m(NOTIFICATION_SOUNDS[selected].label) }}`}
            render={<SelectButton size="sm" />}
            className="w-auto min-w-0"
            disabled={!hasNotificationSound(mode)}
          >
            {name(selected)}
          </MenuTrigger>
          <MenuPopup align="end">
            <MenuRadioGroup
              value={selected}
              onValueChange={(value: NotificationSound) =>
                updateSettings({ notificationSound: value })
              }
            >
              {NotificationSound.literals.map((sound) => (
                <div key={sound} className="grid grid-cols-[1fr_auto]">
                  <MenuRadioItem closeOnClick value={sound}>
                    {name(sound)}
                  </MenuRadioItem>
                  <MenuItem
                    aria-label={gt`Play ${{ sound: m(NOTIFICATION_SOUNDS[sound].label) }}`}
                    closeOnClick={false}
                    onClick={() => previewNotificationSound(sound)}
                  >
                    <PlayIcon />
                  </MenuItem>
                </div>
              ))}
            </MenuRadioGroup>
          </MenuPopup>
        </Menu>
      }
    />
  );
}
