import { create } from "zustand";

import { hasCloudPublicConfig } from "../../cloud/publicConfig";

/** Turning on network access restarts the app, so the window has to find its way back. */
const REOPEN_KEY = "o8:phone-setup-after-restart";
const REOPEN_WITHIN_MS = 3 * 60_000;

function takeReopen(): boolean {
  try {
    const askedAt = Number(localStorage.getItem(REOPEN_KEY));
    localStorage.removeItem(REOPEN_KEY);
    return askedAt > 0 && Date.now() - askedAt < REOPEN_WITHIN_MS;
  } catch {
    return false;
  }
}

export const reopenAfterRestart = (reopen: boolean) => {
  try {
    if (reopen) localStorage.setItem(REOPEN_KEY, String(Date.now()));
    else localStorage.removeItem(REOPEN_KEY);
  } catch {
    // Without storage the person opens the window again after the restart.
  }
};

const reopened = takeReopen();

/** The step stays while the window closes, so it does not change on its way out. */
export const usePhoneSetup = create<{ readonly open: boolean; readonly step: "app" | "code" }>(
  () => ({ open: reopened, step: reopened ? "code" : "app" }),
);

export const showPhoneSetup = () => usePhoneSetup.setState({ open: true, step: "app" });

/** With Connect set up, the phone signs in instead. Only the desktop app can open its network. */
export const phoneSetupIsOffered = () =>
  !hasCloudPublicConfig() && typeof window !== "undefined" && window.desktopBridge !== undefined;
