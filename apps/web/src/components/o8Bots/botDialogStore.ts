import type { O8Bot } from "@oper8/contracts/o8Bots";
import { create } from "zustand";

/** Whether the bot dialog is open, and the bot it changes, or null for a new one. */
export const useBotDialog = create<{ readonly open: boolean; readonly bot: O8Bot | null }>(() => ({
  open: false,
  bot: null,
}));

export const openBotDialog = (bot: O8Bot | null = null) =>
  useBotDialog.setState({ open: true, bot });
export const setBotDialogOpen = (open: boolean) => useBotDialog.setState({ open });
