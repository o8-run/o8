// oxlint-disable effecttsgo/global-timers, effecttsgo/global-date -- A render clock for React hooks, outside an Effect runtime.
import type { EnvironmentId } from "@oper8/contracts/baseSchemas";
import type { ModelSelection } from "@oper8/contracts/modelSelection";
import { isListedThreadLineage } from "@oper8/contracts/orchestrationV2";
import type { IdleCompactionMode } from "@oper8/contracts/settings";
import { COMPACTION_SUGGESTION_MIN_TOKENS } from "@oper8/shared/claudeCompaction";
import type { SelectableModelOption } from "@oper8/shared/model";
import { type M, msg, part, plural } from "gt-i18n";

import { type ClockStore, toServerClock } from "../clock.ts";
import {
  deriveLatestContextWindowSnapshot,
  keptProviderTurns,
  latestProviderTurnTokenUsage,
} from "./contextWindow.ts";
import type { ThreadStructure } from "./models.ts";

/**
 * Smallest chat worth a clock. Claude Code never compacts an idle chat below this either: reading
 * less than 100k again costs little more than a new chat reads to get going.
 */
const MIN_TOKENS = 100_000;
const MINUTE_MS = 60_000;
const SOON_MINUTES = 5;

/** What the provider still remembers of a chat, and until when on the host's clock. */
export interface CacheWindow {
  readonly endsAtMs: number;
  readonly ttlMs: number | null;
  readonly tokens: number;
  /** What the last request ran on: another model or account remembers nothing. */
  readonly instanceId: ModelSelection["instanceId"];
  readonly model: string;
  /** Whether the server's idle compaction would take this chat, where that is switched on. */
  readonly compactable: boolean;
}

/** Null where the provider gives no number, the chat is small, or its last request was dropped. */
export function selectCacheWindow(structure: ThreadStructure | null): CacheWindow | null {
  if (structure === null) return null;
  const { thread } = structure;
  const providerThread = structure.providerThreads.find(
    ({ id }) => id === thread.activeProviderThreadId,
  );
  if (providerThread === undefined) return null;
  const turns = keptProviderTurns(structure);
  const usage = latestProviderTurnTokenUsage(turns, null, providerThread);
  const endsAtMs = Date.parse(usage?.promptCacheExpiresAt ?? "");
  if (usage === null || usage.usedTokens < MIN_TOKENS || !Number.isFinite(endsAtMs)) return null;
  const attemptId = turns.find(({ tokenUsage }) => tokenUsage === usage)?.runAttemptId;
  const runId = structure.attempts.find(({ id }) => id === attemptId)?.runId;
  const run = structure.runs.find(({ id }) => id === runId);
  if (run === undefined) return null;
  // A compaction since then left a new, short conversation behind.
  const context = deriveLatestContextWindowSnapshot(
    structure.visibleTurnItems,
    usage,
    providerThread,
  );
  if (context?.updatedAt !== usage.updatedAt) return null;
  return {
    endsAtMs,
    ttlMs: usage.promptCacheTtlMs ?? null,
    tokens: usage.usedTokens,
    instanceId: run.modelSelection.instanceId,
    model: run.modelSelection.model,
    compactable:
      usage.usedTokens >= COMPACTION_SUGGESTION_MIN_TOKENS &&
      run.status === "completed" &&
      thread.settledAt === null &&
      thread.settledOverride !== "settled" &&
      thread.snoozedUntil == null &&
      isListedThreadLineage(thread.lineage),
  };
}

/** What another model reads before it can answer, where the chat is big enough for that to cost. */
export function selectBigChatTokens(structure: ThreadStructure | null): number | null {
  if (structure === null) return null;
  const providerThread = structure.providerThreads.find(
    ({ id }) => id === structure.thread.activeProviderThreadId,
  );
  if (providerThread === undefined) return null;
  const tokens = deriveLatestContextWindowSnapshot(
    structure.visibleTurnItems,
    latestProviderTurnTokenUsage(keptProviderTurns(structure), null, providerThread),
    providerThread,
  )?.usedTokens;
  return tokens != null && tokens >= MIN_TOKENS ? tokens : null;
}

/** Whether the next message goes to what still remembers the chat. A model may go by an alias. */
export function cacheServesSelection(
  window: CacheWindow,
  selection: Pick<ModelSelection, "instanceId" | "model">,
  models: ReadonlyArray<SelectableModelOption>,
): boolean {
  const slug = (model: string) =>
    models.find((option) => option.slug === model || option.aliases?.includes(model))?.slug ??
    model;
  return window.instanceId === selection.instanceId && slug(window.model) === slug(selection.model);
}

/** Whole minutes left, rounded down so the clock never promises too much. Null once it is over. */
function minutesLeft(window: CacheWindow, environmentId: EnvironmentId): number | null {
  const left = window.endsAtMs - toServerClock(environmentId, Date.now());
  if (left <= 0) return null;
  // A host that never told its time can look further behind than its cache lives.
  return Math.floor(Math.min(left, window.ttlMs ?? left) / MINUTE_MS);
}

/** Whether the app can be seen, and word of every return to it. */
export interface AppInView {
  readonly inView: () => boolean;
  readonly subscribe: (listener: () => void) => () => void;
}

/**
 * The minutes left, waking exactly when they change and only while the app is in view. Timers stand
 * still while a computer sleeps, so every return to the app reads the time anew.
 */
export function cacheMinutesClock(
  environmentId: EnvironmentId,
  window: CacheWindow,
  app: AppInView,
): ClockStore<number | null> {
  const getSnapshot = () => minutesLeft(window, environmentId);
  return {
    getSnapshot,
    subscribe: (listener) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const arm = () => {
        clearTimeout(timer);
        const left = window.endsAtMs - toServerClock(environmentId, Date.now());
        if (left <= 0 || !app.inView()) return;
        // A minute is over once less than it is left, so one millisecond past the full minute.
        timer = setTimeout(tick, Math.min(left, (left % MINUTE_MS) + 1));
      };
      const tick = () => {
        arm();
        listener();
      };
      const unsubscribe = app.subscribe(tick);
      arm();
      return () => {
        clearTimeout(timer);
        unsubscribe();
      };
    },
  };
}

export const cacheEndsSoon = (minutes: number): boolean => minutes < SOON_MINUTES;

/** The clock's few letters, how long is left in words, and what comes after. */
export function cacheClockWords(
  input: {
    readonly minutes: number;
    /** The chat's size as the app writes token counts. */
    readonly tokens: string;
    readonly compacts: boolean;
  },
  resolve: M,
) {
  const { minutes, tokens } = input;
  return {
    short: minutes === 0 ? resolve(msg("<1m")) : resolve(msg`${{ minutes }}m`),
    left:
      minutes === 0
        ? resolve(msg("This chat is cheap to continue for less than a minute."))
        : resolve(
            msg`${plural(
              { minutes },
              {
                one: part`This chat is cheap to continue for ${{ minutes }} more minute.`,
                other: part`This chat is cheap to continue for ${{ minutes }} more minutes.`,
              },
            )}`,
          ),
    after: input.compacts
      ? resolve(msg("Shortly before that it is compacted, so it stays cheap."))
      : resolve(msg`After that, the next message re-reads the whole chat, ${{ tokens }} tokens.`),
  };
}

/** Whether the server compacts this chat by itself before the time is up. */
export const cacheCompactsFirst = (window: CacheWindow, mode: IdleCompactionMode): boolean =>
  window.compactable && mode === "beforeCacheExpires";
