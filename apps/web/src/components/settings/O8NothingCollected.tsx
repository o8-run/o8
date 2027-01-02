import { useGT } from "gt-react";

import { SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

/** Stands in for the telemetry level: no build of ours has anywhere to send usage data. */
export function O8NothingCollected() {
  const gt = useGT();
  const setting = useSearchableSetting();
  return (
    <SettingsRow
      {...setting("telemetry")}
      description={gt`Nothing is collected. No usage data and no crash reports leave this computer.`}
    />
  );
}
