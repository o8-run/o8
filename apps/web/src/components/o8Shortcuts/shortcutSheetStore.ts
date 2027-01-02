import { create } from "zustand";

export const useShortcutSheet = create<{ readonly open: boolean }>(() => ({ open: false }));

export const showShortcuts = () => useShortcutSheet.setState({ open: true });
