import type { ScopedThreadRef } from "@oper8/contracts/environment";
import { create } from "zustand";

/** The chat whose brief is up. It stays set while the window closes, so the page fades as it was. */
export const useBriefDialog = create<{
  readonly open: boolean;
  readonly threadRef: ScopedThreadRef | null;
}>(() => ({ open: false, threadRef: null }));

export const openBrief = (threadRef: ScopedThreadRef) =>
  useBriefDialog.setState({ open: true, threadRef });

export const closeBrief = () => useBriefDialog.setState({ open: false });
