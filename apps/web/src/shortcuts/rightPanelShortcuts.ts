import type { KeybindingCommand } from "@oper8/contracts/keybindings";

import { isContextMenuOpen } from "../contextMenuFallback";

export function isRightPanelShortcutBlockedByContextMenu(command: KeybindingCommand | null) {
  return (command === "rightPanel.close" || command === "rightPanel.toggle") && isContextMenuOpen();
}
