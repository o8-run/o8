import { describe, expect, it } from "vite-plus/test";

import { installChromeGlobals } from "./ChromeGlobals.ts";

describe("installChromeGlobals", () => {
  it("gives an Electron page the chrome globals Google's sign-in looks for", () => {
    const page: { chrome?: Record<string, unknown> } = { chrome: {} };
    installChromeGlobals(page);
    expect(Object.keys(page.chrome ?? {}).toSorted()).toEqual(["app", "csi", "loadTimes"]);
    const app = page.chrome?.app as { isInstalled: boolean };
    expect(app.isInstalled).toBe(false);
    const loadTimes = page.chrome?.loadTimes as () => { connectionInfo: string };
    expect(loadTimes().connectionInfo).toBe("h2");
  });

  it("keeps what the page already has", () => {
    const own = () => "page";
    const page: { chrome?: Record<string, unknown> } = { chrome: { csi: own, runtime: {} } };
    installChromeGlobals(page);
    expect(page.chrome?.csi).toBe(own);
    expect(page.chrome?.runtime).toEqual({});
  });

  it("creates chrome when the page has none", () => {
    const page: { chrome?: Record<string, unknown> } = {};
    installChromeGlobals(page);
    expect(page.chrome?.app).toBeDefined();
  });
});
