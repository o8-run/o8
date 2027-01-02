import { EnvironmentId, ProviderThreadId } from "@oper8/contracts/baseSchemas";
import { ProviderInstanceId } from "@oper8/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import { describe, expect, it, vi } from "vite-plus/test";

import { recordServerClock } from "../clock.ts";
import type { ThreadStructure } from "./models.ts";
import {
  type AppInView,
  cacheCompactsFirst,
  cacheMinutesClock,
  cacheServesSelection,
  type CacheWindow,
  selectCacheWindow,
} from "./o8CacheClock.ts";
import { v2Projection } from "./orchestrationV2TestFixtures.ts";

const claude = ProviderInstanceId.make("claudeAgent");
const now = Date.parse("2026-12-28T12:00:00.000Z");
const MINUTE = 60_000;

const cacheWindow: CacheWindow = {
  endsAtMs: now + 31 * MINUTE + 30_000,
  ttlMs: 60 * MINUTE,
  tokens: 152_000,
  instanceId: claude,
  model: "claude-opus-5-6",
  compactable: false,
};

function chat(
  input: { usedTokens?: number; expiresAt?: string | null; rolledBack?: boolean } = {},
): ThreadStructure {
  const providerThreadId = ProviderThreadId.make("provider-thread");
  const lastTurnAt = "2026-12-28T11:31:30.000Z";
  return {
    ...v2Projection,
    thread: { ...v2Projection.thread, activeProviderThreadId: providerThreadId },
    providerThreads: [
      {
        id: providerThreadId,
        driver: "claudeAgent",
        providerInstanceId: claude,
        contextUsage: null,
        updatedAt: DateTime.makeUnsafe(lastTurnAt),
      },
    ],
    providerTurns: [
      {
        providerThreadId,
        runAttemptId: "attempt-1",
        tokenUsage: {
          usedTokens: input.usedTokens ?? 152_000,
          updatedAt: lastTurnAt,
          promptCacheTtlMs: 60 * MINUTE,
          ...(input.expiresAt === null
            ? {}
            : { promptCacheExpiresAt: input.expiresAt ?? "2026-12-28T12:31:30.000Z" }),
        },
      },
    ],
    runs: [
      {
        id: "run-1",
        ordinal: 1,
        modelSelection: { instanceId: claude, model: "claude-opus-5-6" },
        status: input.rolledBack === true ? "rolled_back" : "completed",
      },
    ],
    attempts: [{ id: "attempt-1", runId: "run-1" }],
  } as unknown as ThreadStructure;
}

/** An app window the test hides and brings back. */
function appWindow() {
  const listeners = new Set<() => void>();
  let visible = true;
  return {
    inView: () => visible,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    show: (next: boolean) => {
      visible = next;
      for (const listener of listeners) listener();
    },
  } satisfies AppInView & { show: (next: boolean) => void };
}

function fakeTime() {
  vi.useFakeTimers({ now });
  return { [Symbol.dispose]: () => vi.useRealTimers() };
}

describe("selectCacheWindow", () => {
  it("takes the time and size from the chat's last request", () => {
    expect(selectCacheWindow(chat())).toEqual(cacheWindow);
  });

  it.each([
    ["the provider gives no number", { expiresAt: null }],
    ["the chat is small", { usedTokens: 99_999 }],
    ["the last request was rolled back", { rolledBack: true }],
  ])("shows nothing when %s", (_, input) => {
    expect(selectCacheWindow(chat(input))).toBeNull();
  });

  it("promises a compaction only for chats the server would compact", () => {
    const compacts = (usedTokens: number, mode: "beforeCacheExpires" | "onReturn") =>
      cacheCompactsFirst(selectCacheWindow(chat({ usedTokens }))!, mode);
    expect(compacts(250_000, "beforeCacheExpires")).toBe(true);
    expect(compacts(250_000, "onReturn")).toBe(false);
    expect(compacts(152_000, "beforeCacheExpires")).toBe(false);
  });
});

it("serves the same model by either name, and no other model or account", () => {
  const models = [{ slug: "claude-opus-5-6", name: "Opus", aliases: ["opus"] }];
  const serves = (instanceId: string, model: string) =>
    cacheServesSelection(
      cacheWindow,
      { instanceId: ProviderInstanceId.make(instanceId), model },
      models,
    );
  expect(serves("claudeAgent", "opus")).toBe(true);
  expect(serves("claudeAgent", "claude-sonnet-5-6")).toBe(false);
  expect(serves("claude_work", "claude-opus-5-6")).toBe(false);
});

describe("cacheMinutesClock", () => {
  it("wakes once per minute, down to the end, and then stops", () => {
    using _time = fakeTime();
    const clock = cacheMinutesClock(EnvironmentId.make("clock-ticks"), cacheWindow, appWindow());
    const seen: Array<number | null> = [];
    const unsubscribe = clock.subscribe(() => seen.push(clock.getSnapshot()));
    expect(clock.getSnapshot()).toBe(31);

    vi.advanceTimersByTime(3 * MINUTE);
    expect(seen).toEqual([30, 29, 28]);

    vi.advanceTimersByTime(60 * MINUTE);
    expect(seen).toHaveLength(32);
    expect(seen.slice(-2)).toEqual([0, null]);
    expect(vi.getTimerCount()).toBe(0);
    unsubscribe();
  });

  it("stands still out of view and is right again on return, also after sleep", () => {
    using _time = fakeTime();
    const app = appWindow();
    const clock = cacheMinutesClock(EnvironmentId.make("clock-sleep"), cacheWindow, app);
    const listener = vi.fn();
    const unsubscribe = clock.subscribe(listener);

    app.show(false);
    listener.mockClear();
    expect(vi.getTimerCount()).toBe(0);

    // Asleep: the wall clock moves on and no timer fires.
    vi.setSystemTime(now + 20 * MINUTE);
    expect(listener).not.toHaveBeenCalled();
    app.show(true);
    expect(listener).toHaveBeenCalledOnce();
    expect(clock.getSnapshot()).toBe(11);

    unsubscribe();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("goes by the host's clock, not the phone's", () => {
    using _time = fakeTime();
    const environmentId = EnvironmentId.make("clock-skew");
    // This device runs ten minutes behind its host.
    recordServerClock(environmentId, {
      serverTimeMs: now + 10 * MINUTE,
      requestedAtMs: now,
      receivedAtMs: now,
    });
    expect(cacheMinutesClock(environmentId, cacheWindow, appWindow()).getSnapshot()).toBe(21);
  });

  it("never shows more than the cache lives, on a host that never told its time", () => {
    using _time = fakeTime();
    vi.setSystemTime(now - 3 * 60 * MINUTE);
    const clock = cacheMinutesClock(EnvironmentId.make("clock-unknown"), cacheWindow, appWindow());
    expect(clock.getSnapshot()).toBe(60);
  });
});
