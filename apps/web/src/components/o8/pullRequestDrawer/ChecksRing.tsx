import { countedPullRequestChecks } from "@oper8/client-runtime/pull-request-drawer";
import type { PullRequestCheck } from "@oper8/contracts/pullRequest";
import { CircleAlertIcon } from "lucide-react";
import type { CSSProperties } from "react";

import { useNowSecond } from "~/hooks/useNowSecond";
import { cn } from "~/lib/utils";
import { PullRequestGlyph } from "../../pullRequest/pullRequestIcons";

const RADIUS = 6;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;
/** Past this many the arcs would be dots, so checks share arcs by how they ended. */
const MAX_ARCS = 12;

type ArcTone = "passed" | "failed" | "running" | "waiting";

const FILL: Record<ArcTone, string> = {
  passed: "stroke-success",
  failed: "stroke-destructive",
  running: "stroke-running",
  waiting: "stroke-running",
};

function arcTone(check: PullRequestCheck): ArcTone {
  switch (check.status) {
    case "failure":
    case "cancelled":
      return "failed";
    case "pending":
      return check.startedAt === undefined ? "waiting" : "running";
    case "action-required":
      return "waiting";
    default:
      return "passed";
  }
}

interface Arc {
  readonly key: string;
  readonly tone: ArcTone;
  readonly size: number;
  /** Where it starts, as a share of the ring. */
  readonly from: number;
}

function arcsOf(checks: ReadonlyArray<PullRequestCheck>): ReadonlyArray<Arc> {
  const counted = countedPullRequestChecks(checks)
    .map((check) => ({ name: check.name, tone: arcTone(check) }))
    // By name, so an arc keeps its place when the host lists the same checks in another order.
    .toSorted((a, b) => a.name.localeCompare(b.name));
  if (counted.length <= MAX_ARCS) {
    const size = 1 / counted.length;
    return counted.map(({ name, tone }, index) => ({
      key: `${name}:${index}`,
      tone,
      size,
      from: index * size,
    }));
  }
  const tones = ["passed", "failed", "running", "waiting"] as const;
  const shares = tones.map(
    (tone) => counted.filter((check) => check.tone === tone).length / counted.length,
  );
  return tones.flatMap((tone, index) => {
    const size = shares[index]!;
    const from = shares.slice(0, index).reduce((sum, share) => sum + share, 0);
    return size === 0 ? [] : [{ key: tone, tone, size, from }];
  });
}

/** One arc per check: faint while it waits, half drawn while it runs, whole once it ends. */
function Ring({ checks }: { readonly checks: ReadonlyArray<PullRequestCheck> }) {
  const arcs = arcsOf(checks);
  const gap = arcs.length > 1 ? 3.4 : 0;
  return (
    <svg viewBox="0 0 16 16" className="size-4 -rotate-90 overflow-visible" fill="none">
      {arcs.map(({ key, tone, size, from }) => {
        const length = Math.max(0.6, size * CIRCUMFERENCE - gap);
        const angle = (from + gap / 2 / CIRCUMFERENCE) * 360;
        const drawn = tone === "waiting" ? 0 : tone === "running" ? 0.5 : 1;
        return (
          <g key={key} transform={`rotate(${angle} 8 8)`} strokeWidth={2} strokeLinecap="round">
            <circle
              cx={8}
              cy={8}
              r={RADIUS}
              className="stroke-foreground/15"
              strokeDasharray={`${length} ${CIRCUMFERENCE}`}
            />
            <circle
              cx={8}
              cy={8}
              r={RADIUS}
              className={cn(
                FILL[tone],
                "transition-[stroke-dashoffset,stroke,opacity] duration-240 ease-out motion-reduce:transition-none",
                drawn === 0 && "opacity-0",
              )}
              strokeDasharray={`${length} ${CIRCUMFERENCE}`}
              strokeDashoffset={length * (1 - drawn)}
            />
          </g>
        );
      })}
    </svg>
  );
}

/** An agent or the host is at work: a quarter arc that steps once a second and rests between. */
function WorkingRing() {
  const turn = Math.floor(useNowSecond() / 1000) % 4_000;
  return (
    <svg
      viewBox="0 0 16 16"
      className="size-4 rotate-(--turn) transition-transform duration-280 ease-out motion-reduce:rotate-0 motion-reduce:transition-none"
      style={{ "--turn": `${turn * 90}deg` } as CSSProperties}
      fill="none"
      strokeWidth={2}
      strokeLinecap="round"
    >
      <circle cx={8} cy={8} r={RADIUS} className="stroke-foreground/15" />
      <circle
        cx={8}
        cy={8}
        r={RADIUS}
        className="stroke-running"
        strokeDasharray={`${CIRCUMFERENCE * 0.28} ${CIRCUMFERENCE}`}
      />
    </svg>
  );
}

/** The mark at the start of the closed line. */
export function DrawerMark(props: {
  readonly kind: "checks" | "working" | "conflicts" | "attention" | "merged" | "ready" | "waiting";
  readonly checks: ReadonlyArray<PullRequestCheck>;
}) {
  const hasChecks = countedPullRequestChecks(props.checks).length > 0;
  // A ring that already shows every check says "ready" by being whole and green.
  const kind =
    props.kind === "ready" || props.kind === "waiting" || props.kind === "checks"
      ? "checks"
      : props.kind;
  const Glyph = kind === "merged" ? PullRequestGlyph.merged : PullRequestGlyph.conflicting;
  return (
    <span aria-hidden className="grid size-4 shrink-0 place-items-center">
      <span
        key={kind}
        className="grid place-items-center transition-[opacity,scale] duration-200 ease-out motion-reduce:transition-none starting:scale-75 starting:opacity-0"
      >
        {kind === "working" ? (
          <WorkingRing />
        ) : kind === "attention" ? (
          <CircleAlertIcon className="size-4 text-destructive-foreground" />
        ) : kind !== "checks" ? (
          <Glyph
            className={cn("size-4", kind === "merged" ? "text-merged" : "text-warning-foreground")}
          />
        ) : hasChecks ? (
          <Ring checks={props.checks} />
        ) : (
          <span
            className={cn(
              "size-1.5 rounded-full transition-colors duration-200",
              props.kind === "ready"
                ? "bg-success"
                : props.kind === "waiting"
                  ? "bg-warning"
                  : "bg-muted-foreground/60",
            )}
          />
        )}
      </span>
    </span>
  );
}
