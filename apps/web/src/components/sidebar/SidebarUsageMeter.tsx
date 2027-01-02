import { useAtomValue } from "@effect/atom-react";
import { ProviderDriverKind } from "@oper8/contracts/providerInstance";
import {
  collectLimitAccounts,
  collectLimitPools,
  displayLimitWindows,
  type LimitPoolWindow,
} from "@oper8/shared/usageLimits";
import { T, Var } from "gt-react";
import { memo, useState } from "react";

import { environmentPresentations } from "../../state/presentation";
import { PreviewCard, PreviewCardPopup, PreviewCardTrigger } from "../ui/preview-card";
import { SidebarMenuButton, SidebarMenuItem } from "../ui/sidebar";

const CODEX = ProviderDriverKind.make("codex");
const CLAUDE = ProviderDriverKind.make("claudeAgent");
const ANTIGRAVITY = ProviderDriverKind.make("antigravity");
// oper8's mark colours in every theme: Codex blue outside, oper8 orange for Claude inside.
const CODEX_BLUE = "#3b82f6";
const O8_ORANGE = "#ff5a1f";
const GEMINI_VIOLET = "#8b5cf6";
const OUTER_RADIUS = 9;
const INNER_RADIUS = 4.6;
const RING_WEIGHT = 2.4;

/** A ring's arc on the 24-unit icon grid, from twelve o'clock clockwise. */
export function usageRingPath(radius: number, share: number): string {
  const clamped = Math.min(1, Math.max(0, share));
  const top = 12 - radius;
  if (clamped >= 1) {
    // A full turn has no distinct end point; draw it as two halves.
    return `M12 ${top} A${radius} ${radius} 0 1 1 12 ${12 + radius} A${radius} ${radius} 0 1 1 12 ${top}`;
  }
  const angle = clamped * Math.PI * 2;
  const x = (12 + radius * Math.sin(angle)).toFixed(2);
  const y = (12 - radius * Math.cos(angle)).toFixed(2);
  return `M12 ${top} A${radius} ${radius} 0 ${clamped > 0.5 ? 1 : 0} 1 ${x} ${y}`;
}

/** "3d 4h", "2h 10m", "12m": the time until a window refills. */
export function usageCountdown(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / 60_000));
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes % 60}m`;
  return `${minutes}m`;
}

/** Antigravity's Gemini windows, each named by its window alone: "Session", "Weekly". */
export function geminiWindows(windows: readonly LimitPoolWindow[]): readonly LimitPoolWindow[] {
  // The server labels Gemini's windows plainly ("Session"); the bucket id still says Gemini.
  return windows
    .filter(
      (window) =>
        (/^gemini/i.test(window.id) || /^gemini/i.test(window.label)) &&
        (window.kind === "session" || window.kind === "weekly"),
    )
    .map((window) => ({ ...window, label: window.label.replace(/^[^·]*·\s*/u, "") }));
}

/** One window in the hover card: label, the share used with an even-pace tick, what is left, reset. */
function UsageWindowRow(props: { readonly window: LimitPoolWindow; readonly now: number }) {
  const { window, now } = props;
  const used = Math.min(100, Math.max(0, window.usedPercent));
  const pace = window.paceRemainingPercent === null ? null : 100 - window.paceRemainingPercent;
  const reset = window.resets.reduce<number | null>(
    (earliest, entry) => (earliest === null || entry.at < earliest ? entry.at : earliest),
    null,
  );
  return (
    <div className="flex h-4.5 items-center gap-2 text-xs">
      <span className="w-22 shrink-0 truncate text-muted-foreground">{window.label}</span>
      <span className="relative h-1 flex-1 rounded-full bg-border">
        <span
          className="block h-full rounded-full bg-primary"
          style={{ width: `${used}%`, ...(used >= 80 ? { backgroundColor: O8_ORANGE } : {}) }}
        />
        {pace === null ? null : (
          <span
            className="absolute -top-0.5 h-2 w-px bg-muted-foreground"
            style={{ left: `${pace}%` }}
          />
        )}
      </span>
      <span className="min-w-16 shrink-0 text-right whitespace-nowrap tabular-nums">
        <T>
          <Var>{Math.round(used)}</Var>% used
        </T>
      </span>
      <span className="min-w-12 shrink-0 text-right whitespace-nowrap text-muted-foreground tabular-nums">
        {reset === null || reset <= now ? "" : usageCountdown(reset - now)}
      </span>
    </div>
  );
}

/**
 * oper8's usage mark: two rings that fill with the week's use, Codex outside in blue and Claude
 * inside in orange. The same size as the icons beside it; hovering opens oper8's card with every
 * window on one line.
 */
export const SidebarUsageMeter = memo(function SidebarUsageMeter(props: {
  readonly label: string;
  readonly onClick: () => void;
}) {
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const [open, setOpen] = useState(false);
  // Read the clock when the card opens: percentages come from the providers, the clock only
  // places the pace tick and the countdown.
  const [now, setNow] = useState(() => Date.now());
  const pools = collectLimitPools(collectLimitAccounts(presentations), now);
  const plan = (
    driver: ProviderDriverKind,
    name: string,
    color: string,
    pick?: (windows: readonly LimitPoolWindow[]) => readonly LimitPoolWindow[],
  ) => {
    const pool = pools.find((candidate) => candidate.driver === driver);
    const all = pool === undefined ? [] : displayLimitWindows(pool);
    const windows = pick ? pick(all) : all;
    if (windows.length === 0) return null;
    const weekly = windows.filter((window) => window.kind === "weekly");
    return {
      name,
      color,
      windows,
      share:
        weekly.length === 0 ? 0 : Math.max(...weekly.map((window) => window.usedPercent)) / 100,
    };
  };
  const codex = plan(CODEX, "Codex", CODEX_BLUE);
  const claude = plan(CLAUDE, "Claude", O8_ORANGE);
  const gemini = plan(ANTIGRAVITY, "Gemini", GEMINI_VIOLET, geminiWindows);
  const plans = [claude, codex, gemini].filter((entry) => entry !== null);
  const label =
    plans.length === 0
      ? props.label
      : `${props.label}. ${plans
          .map(
            (entry) =>
              `${entry.name}: ${entry.windows
                .map((window) => `${window.label} ${Math.round(window.remainingPercent)}% left`)
                .join(", ")}`,
          )
          .join(" · ")}`;

  return (
    <SidebarMenuItem className="shrink-0">
      <PreviewCard
        open={open}
        onOpenChange={(next) => {
          if (next) setNow(Date.now());
          setOpen(next);
        }}
      >
        <PreviewCardTrigger
          delay={150}
          closeDelay={120}
          render={
            <SidebarMenuButton
              aria-label={label}
              onClick={() => {
                setOpen(false);
                props.onClick();
              }}
              size="icon"
            >
              <svg aria-hidden viewBox="0 0 24 24" fill="none" strokeWidth={RING_WEIGHT}>
                <path d={usageRingPath(OUTER_RADIUS, 1)} stroke="currentColor" opacity={0.28} />
                <path d={usageRingPath(INNER_RADIUS, 1)} stroke="currentColor" opacity={0.28} />
                {codex !== null && codex.share >= 0.025 ? (
                  <path d={usageRingPath(OUTER_RADIUS, codex.share)} stroke={CODEX_BLUE} />
                ) : null}
                {claude !== null && claude.share >= 0.025 ? (
                  <path d={usageRingPath(INNER_RADIUS, claude.share)} stroke={O8_ORANGE} />
                ) : null}
              </svg>
            </SidebarMenuButton>
          }
        />
        <PreviewCardPopup align="start" className="w-80 max-w-[calc(100vw-2rem)]" side="top">
          <div className="flex flex-col gap-2.5 p-3.5">
            <div className="text-sm">{props.label}</div>
            {plans.length === 0 ? (
              <div className="text-xs text-muted-foreground">
                <T>No connected runtime reports usage yet.</T>
              </div>
            ) : (
              plans.map((entry) => (
                <div className="flex flex-col gap-1.5 border-t pt-2.5" key={entry.name}>
                  <div className="flex items-center gap-1.5 text-xs font-medium">
                    <span
                      className="size-1.5 rounded-full"
                      style={{ backgroundColor: entry.color }}
                    />
                    {entry.name}
                  </div>
                  {entry.windows.map((window) => (
                    <UsageWindowRow key={window.id} now={now} window={window} />
                  ))}
                </div>
              ))
            )}
            {plans.length === 0 ? null : (
              <div className="flex justify-between border-t pt-2 text-xs text-muted-foreground">
                <span>
                  <T>Tick marks an even pace</T>
                </span>
                <span>
                  <T>Open usage ›</T>
                </span>
              </div>
            )}
          </div>
        </PreviewCardPopup>
      </PreviewCard>
    </SidebarMenuItem>
  );
});
