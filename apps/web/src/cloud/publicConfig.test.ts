import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { connectAsksFirst, turnConnect } from "./o8ConnectChoice.ts";
import {
  connectIsOffered,
  hasCloudPublicConfig,
  resolveCloudPublicConfig,
} from "./publicConfig.ts";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("connectIsOffered", () => {
  it("uses desktop defaults only when the frontend has no Connect deployment", () => {
    const connectConfig = {
      clerkPublishableKey: `pk_live_${btoa("clerk.example.com$")}`,
      clerkJwtTemplate: "desktop",
      relayUrl: "https://relay.example.com",
    };
    vi.stubEnv("VITE_CLERK_PUBLISHABLE_KEY", "");
    vi.stubEnv("VITE_CLERK_JWT_TEMPLATE", "");
    vi.stubEnv("VITE_OPER8_RELAY_URL", "");
    vi.stubGlobal("window", { desktopBridge: {} });
    expect(connectIsOffered()).toBe(false);

    vi.stubGlobal("window", { desktopBridge: { connectConfig } });
    expect(resolveCloudPublicConfig()).toMatchObject(connectConfig);
    expect(connectIsOffered()).toBe(true);

    vi.stubEnv("VITE_OPER8_RELAY_URL", "https://self-hosted.example.test");
    expect(connectIsOffered()).toBe(false);
    expect(resolveCloudPublicConfig().clerkPublishableKey).toBeNull();

    vi.stubEnv("VITE_CLERK_PUBLISHABLE_KEY", "pk_test_self_hosted");
    vi.stubEnv("VITE_CLERK_JWT_TEMPLATE", "self-hosted");
    expect(resolveCloudPublicConfig()).toMatchObject({
      clerkPublishableKey: "pk_test_self_hosted",
      clerkJwtTemplate: "self-hosted",
      relayUrl: "https://self-hosted.example.test",
    });
  });

  it("stays off until the person turns it on, in a build that asks first", () => {
    const stored = new Map<string, string>();
    vi.stubEnv("VITE_CLERK_PUBLISHABLE_KEY", "pk_test_example");
    vi.stubEnv("VITE_CLERK_JWT_TEMPLATE", "oper8-relay");
    vi.stubEnv("VITE_OPER8_RELAY_URL", "https://relay.example.test");
    vi.stubGlobal("window", {
      desktopBridge: {},
      localStorage: {
        getItem: (key: string) => stored.get(key) ?? null,
        setItem: (key: string, value: string) => stored.set(key, value),
        removeItem: (key: string) => stored.delete(key),
      },
      location: { reload: () => {} },
    });
    expect(connectIsOffered()).toBe(true);
    expect(hasCloudPublicConfig()).toBe(!connectAsksFirst());

    turnConnect(true);
    expect(hasCloudPublicConfig()).toBe(true);

    turnConnect(false);
    expect(hasCloudPublicConfig()).toBe(!connectAsksFirst());
  });

  it("rejects an insecure relay URL", () => {
    vi.stubEnv("VITE_CLERK_PUBLISHABLE_KEY", "pk_test_example");
    vi.stubEnv("VITE_CLERK_JWT_TEMPLATE", "oper8-relay");
    vi.stubEnv("VITE_OPER8_RELAY_URL", "http://relay.example.test");

    expect(connectIsOffered()).toBe(false);
  });

  describe("browser origins", () => {
    beforeEach(() => {
      vi.stubEnv("VITE_CLERK_PUBLISHABLE_KEY", `pk_live_${btoa("clerk.example.com$")}`);
      vi.stubEnv("VITE_CLERK_JWT_TEMPLATE", "oper8-relay");
      vi.stubEnv("VITE_OPER8_RELAY_URL", "https://relay.example.test");
    });

    it.each(["https://example.com", "https://nightly.app.example.com:443"])(
      "enables production auth on the configured root and subdomains: %s",
      (origin) => {
        vi.stubGlobal("window", { location: new URL(origin) });

        expect(connectIsOffered()).toBe(true);
      },
    );

    it.each(["http://localhost:3773", "https://machine.example.ts.net"])(
      "disables production auth on private browser origins: %s",
      (origin) => {
        vi.stubGlobal("window", { location: new URL(origin) });

        expect(connectIsOffered()).toBe(false);
      },
    );

    it("keeps production keys available in the Electron auth shell", () => {
      vi.stubGlobal("window", { location: new URL("file:///app/index.html"), desktopBridge: {} });

      expect(connectIsOffered()).toBe(true);
    });
  });
});
