/** What a plan's usage limits mean for the work an agent is about to do. Nothing here reads or sends. */
import type { ServerProviderUsageWindow } from "@oper8/contracts/providerUsageLimits";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

/** A time in which a provider counts use for less than it is. */
export interface LimitPromotion {
  readonly driver: string;
  readonly from: string;
  readonly until: string;
  readonly countsAs: number;
}

/** https://support.claude.com/en/articles/19096155-holiday-2026-usage-promotion */
const LIMIT_PROMOTIONS: ReadonlyArray<LimitPromotion> = [
  {
    driver: "claudeAgent",
    from: "2026-12-21T19:00:00.000Z",
    until: "2027-01-04T00:00:00.000Z",
    countsAs: 0.5,
  },
];

const promotionAt = (driver: string, at: number): LimitPromotion | undefined =>
  LIMIT_PROMOTIONS.find(
    (promotion) =>
      promotion.driver === driver &&
      at >= Date.parse(promotion.from) &&
      at < Date.parse(promotion.until),
  );

/** How much of a dollar's worth of work counted toward the limits at that time. */
export const countsAs = (driver: string, at: number): number =>
  promotionAt(driver, at)?.countsAs ?? 1;

type Window = Pick<
  ServerProviderUsageWindow,
  "kind" | "label" | "usedPercent" | "resetsAt" | "windowDurationMins" | "modelIds"
> & { readonly id: string };

export interface LiveWindow {
  readonly label: string;
  readonly used: number;
  readonly left: number;
  readonly resetsAt: number;
  readonly startedAt: number;
}

const live = (window: Window, now: number): LiveWindow | null => {
  if (window.resetsAt === undefined || window.windowDurationMins === undefined) return null;
  const resetsAt = Date.parse(window.resetsAt);
  if (!(resetsAt > now)) return null;
  return {
    label: window.label,
    used: window.usedPercent,
    left: Math.max(0, 100 - window.usedPercent),
    resetsAt,
    startedAt: resetsAt - window.windowDurationMins * MINUTE_MS,
  };
};

/** Limits of single models have an id that goes on from the window's, like `seven_day_fable`. */
const isWhole = (window: Window) =>
  window.modelIds === undefined &&
  (window.id === "seven_day" || !window.id.startsWith("seven_day"));

export interface PlanLimits {
  readonly session: LiveWindow | null;
  readonly week: LiveWindow | null;
  /** Limits that hold for one kind of model only. */
  readonly models: ReadonlyArray<LiveWindow>;
}

export const readPlanLimits = (windows: ReadonlyArray<Window>, now: number): PlanLimits => {
  const pick = (kind: Window["kind"]) =>
    windows
      .filter((window) => window.kind === kind && isWhole(window))
      .map((window) => live(window, now))
      .find((window) => window !== null) ?? null;
  return {
    session: pick("session"),
    week: pick("weekly"),
    models: windows
      .filter((window) => window.kind === "weekly" && !isWhole(window))
      .flatMap((window) => live(window, now) ?? []),
  };
};

export type LimitLevel =
  /** Work would stop well before the reset at this pace. */
  | { readonly type: "low"; readonly until: number }
  | { readonly type: "normal" }
  /** The reset is near, and the usual pace would leave some of the week unused. */
  | { readonly type: "spare"; readonly leftOver: number };

const SESSION_LOW = 15;
/**
 * Below this part of what an even pace would have left, the week runs out early. Pace alone
 * decides: 3% left is plenty two hours before the reset, and the aim is 100% right at it.
 */
const BEHIND = 0.5;
const SPARE_WITHIN_MS = 24 * HOUR_MS;
const SPARE_AT_LEAST = 3;

export const limitLevel = (limits: PlanLimits, now: number): LimitLevel => {
  const { session, week } = limits;
  if (week !== null) {
    const length = week.resetsAt - week.startedAt;
    const evenPaceLeft = (100 * (week.resetsAt - now)) / length;
    const soon = week.resetsAt - now < 15 * MINUTE_MS;
    if (!soon && week.left < BEHIND * evenPaceLeft) {
      return { type: "low", until: week.resetsAt };
    }
  }
  if (session !== null && session.left <= SESSION_LOW && session.resetsAt - now > 10 * MINUTE_MS) {
    return { type: "low", until: session.resetsAt };
  }
  if (week !== null && week.resetsAt - now <= SPARE_WITHIN_MS) {
    const usualUse = (week.used / (now - week.startedAt)) * (week.resetsAt - now);
    const leftOver = week.left - usualUse;
    if (leftOver >= SPARE_AT_LEAST) {
      return { type: "spare", leftOver: Math.floor(leftOver) };
    }
  }
  return { type: "normal" };
};

/** Room to finish before use counts in full again. */
const BEFORE_PROMOTION_ENDS_MS = 4 * HOUR_MS;
const AFTER_RESET_MS = 2 * MINUTE_MS;

/**
 * When held work starts at the latest. It starts sooner when there turns out to be room to spare.
 * Null when there is no reason to wait.
 */
export const heldUntil = (limits: PlanLimits, driver: string, now: number): number | null => {
  const level = limitLevel(limits, now);
  if (level.type === "low") return level.until + AFTER_RESET_MS;
  if (level.type === "spare" || limits.week === null) return null;
  const reset = limits.week.resetsAt + AFTER_RESET_MS;
  const promotion = promotionAt(driver, now);
  if (promotion === undefined) return reset;
  const cheapUntil = Date.parse(promotion.until) - BEFORE_PROMOTION_ENDS_MS;
  return cheapUntil >= reset ? reset : cheapUntil > now ? cheapUntil : null;
};

export interface LimitsTextInput {
  readonly provider: string;
  readonly driver: string;
  readonly limits: PlanLimits;
  readonly now: number;
  /** A time as the owner reads it, like "Wed 7:00 AM". */
  readonly time: (at: number) => string;
}

const HOLD =
  "put heavy work on hold with `o8_hold_job` (a big audit, several agents, a long rewrite, long runs)";

/** What the agent reads before its turn. Null when the plan shows no limits. */
export const limitsText = (input: LimitsTextInput): string | null => {
  const { limits, now, time } = input;
  const { session, week } = limits;
  if (session === null && week === null) return null;
  const level = limitLevel(limits, now);
  const parts = [
    ...(week === null ? [] : [`${week.used}% of the week used, resets ${time(week.resetsAt)}`]),
    ...(session === null
      ? []
      : [`${session.used}% of the current session, resets ${time(session.resetsAt)}`]),
    ...limits.models.map(({ label, used }) => `${label} ${used}% of its own part of the week`),
  ];
  const lines = [`${input.provider} plan limits now: ${parts.join("; ")}.`];
  const promotion = promotionAt(input.driver, now);
  if (promotion !== undefined) {
    lines.push(
      `Until ${time(Date.parse(promotion.until))} use counts for only ${promotion.countsAs * 100}% of normal, so heavy work is cheaper before then than after.`,
    );
  }
  if (level.type === "low") {
    lines.push(
      `Running low until ${time(level.until)}. Do what was asked and little more. Hand work off only to the smallest model that can do it, and ${HOLD}. It starts by itself after the reset; say in one line what you held. When the user says to do it now, do it.`,
    );
  } else if (level.type === "spare") {
    lines.push(
      `About ${level.leftOver}% would go unused at the reset. Do heavy work now and in full. If you know of a heavy job worth doing before the reset, name it in one line.`,
    );
  } else if (week !== null && week.resetsAt - now <= SPARE_WITHIN_MS) {
    lines.push(
      "The week is on course to be used up right at its reset, which is the aim. Don't hold or trim work because the share is high.",
    );
  }
  return `<o8_limits>\n${lines.join("\n")}\n</o8_limits>`;
};
