import { PencilLineIcon, VideoIcon } from "lucide-react";
import { T } from "gt-react";

import { MenuItem } from "../ui/menu";
import { drawTalkBridge, useDrawTalkSettings } from "./drawTalkSettings";

export const useCanDrawTalk = () =>
  useDrawTalkSettings()[0].enabled && drawTalkBridge() !== undefined;

/** The entries in the message box's attach menu. */
export function DrawTalkMenuItems() {
  if (!useCanDrawTalk()) return null;
  return (
    <>
      <MenuItem onClick={() => void drawTalkBridge()?.start("draw")}>
        <PencilLineIcon />
        <T context="attach menu item, lets the person draw on their screen while talking">
          Draw and talk…
        </T>
      </MenuItem>
      <MenuItem onClick={() => void drawTalkBridge()?.start("record")}>
        <VideoIcon />
        <T context="attach menu item, makes a movie of the screen">Record the screen…</T>
      </MenuItem>
    </>
  );
}
