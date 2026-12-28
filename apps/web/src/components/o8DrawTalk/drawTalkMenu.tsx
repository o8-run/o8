import { PencilLineIcon } from "lucide-react";
import { T } from "gt-react";

import { MenuItem } from "../ui/menu";
import { drawTalkBridge, useDrawTalkSettings } from "./drawTalkSettings";

export const useCanDrawTalk = () =>
  useDrawTalkSettings()[0].enabled && drawTalkBridge() !== undefined;

/** The entry in the message box's attach menu. */
export function DrawTalkMenuItem() {
  if (!useCanDrawTalk()) return null;
  return (
    <MenuItem onClick={() => void drawTalkBridge()?.start()}>
      <PencilLineIcon />
      <T context="attach menu item, lets the person draw on their screen while talking">
        Draw and talk…
      </T>
    </MenuItem>
  );
}
