// oxlint-disable effecttsgo/global-date -- these mimic browser APIs that read the page clock.
/**
 * Chrome gives every page `chrome.app`, `chrome.csi` and `chrome.loadTimes`; Electron gives an
 * empty `chrome`. Google's sign-in checks for them and, finding none, refuses the browser as
 * "not secure" whatever the User-Agent says. Runs in the page's world before its scripts, and
 * leaves alone anything the page already has.
 */
export function installChromeGlobals(target: { chrome?: unknown } = globalThis as never) {
  const chrome = (
    typeof target.chrome === "object" && target.chrome !== null ? target.chrome : {}
  ) as Record<string, unknown>;
  const now = () => Date.now() / 1000;
  chrome.app ??= {
    isInstalled: false,
    InstallState: { DISABLED: "disabled", INSTALLED: "installed", NOT_INSTALLED: "not_installed" },
    RunningState: {
      CANNOT_RUN: "cannot_run",
      READY_TO_RUN: "ready_to_run",
      RUNNING: "running",
    },
    getDetails: () => null,
    getIsInstalled: () => false,
    runningState: () => "cannot_run",
  };
  chrome.csi ??= () => ({
    startE: Date.now(),
    onloadT: Date.now(),
    pageT: performance.now(),
    tran: 15,
  });
  chrome.loadTimes ??= () => ({
    requestTime: now(),
    startLoadTime: now(),
    commitLoadTime: now(),
    finishDocumentLoadTime: 0,
    finishLoadTime: 0,
    firstPaintTime: 0,
    firstPaintAfterLoadTime: 0,
    navigationType: "Other",
    wasFetchedViaSpdy: true,
    wasNpnNegotiated: true,
    npnNegotiatedProtocol: "h2",
    wasAlternateProtocolAvailable: false,
    connectionInfo: "h2",
  });
  target.chrome = chrome;
}
