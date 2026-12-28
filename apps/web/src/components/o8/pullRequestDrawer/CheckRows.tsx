import {
  countedPullRequestChecks,
  parsePullRequestCheckFailure,
  pullRequestCheckTimeline,
  type PullRequestCheckTimeline,
} from "@oper8/client-runtime/pull-request-drawer";
import type { EnvironmentId } from "@oper8/contracts/baseSchemas";
import type { PullRequestCheck, PullRequestRef } from "@oper8/contracts/pullRequest";
import { formatWholeSecondsDuration } from "@oper8/shared/orchestrationTimingCopy";
import { useGT, useMessages } from "gt-react";
import { type CSSProperties, useState } from "react";

import { useNowSecond } from "~/hooks/useNowSecond";
import { cn } from "~/lib/utils";
import { pullRequestEnvironment } from "../../../state/pullRequests";
import { useEnvironmentQuery } from "../../../state/query";
import { AnimatedHeight } from "../../AnimatedHeight";
import { pullRequestCheckStatusLabel } from "../../pullRequest/pullRequestPresentation";

const MAX_ROWS = 8;

const isFailed = (check: PullRequestCheck) =>
  check.status === "failure" || check.status === "cancelled";

/** The order they started in, so the bars step down the timeline; the unstarted wait at the end. */
function inStartOrder(checks: ReadonlyArray<PullRequestCheck>) {
  return checks.toSorted((a, b) => {
    const [from, to] = [a, b].map((check) =>
      check.startedAt === undefined ? Number.POSITIVE_INFINITY : Date.parse(check.startedAt),
    ) as [number, number];
    return from === to ? 0 : from - to;
  });
}

function CheckMark({ check }: { readonly check: PullRequestCheck }) {
  const kind =
    check.status === "pending"
      ? check.startedAt === undefined
        ? "queued"
        : "running"
      : isFailed(check)
        ? "failed"
        : check.status === "success"
          ? "passed"
          : "other";
  return (
    <svg
      key={kind}
      aria-hidden
      viewBox="0 0 14 14"
      fill="none"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="size-3.5 shrink-0"
    >
      {kind === "passed" ? (
        <path
          d="M3 7.4 5.8 10 11 4.4"
          pathLength={12}
          strokeDasharray={12}
          className="animate-check-draw stroke-success motion-reduce:animate-none"
        />
      ) : kind === "failed" ? (
        <path d="m4 4 6 6m0-6-6 6" className="stroke-destructive" />
      ) : kind === "running" ? (
        <circle cx={7} cy={7} r={2.25} className="fill-running" />
      ) : (
        <circle
          cx={7}
          cy={7}
          r={kind === "queued" ? 2.25 : 1.5}
          className={kind === "queued" ? "stroke-muted-foreground/60" : "fill-muted-foreground/60"}
        />
      )}
    </svg>
  );
}

function Failure(props: {
  readonly environmentId: EnvironmentId;
  readonly reference: PullRequestRef;
  readonly headSha: string | undefined;
  readonly check: PullRequestCheck;
}) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId, reference, headSha, check } = props;
  const query = useEnvironmentQuery(
    pullRequestEnvironment.checkLog({
      environmentId,
      input: { ...reference, check: check.name, ...(headSha === undefined ? {} : { headSha }) },
    }),
    m,
  );
  const log = query.data?.log ?? null;
  if (log === null) {
    return (
      <p className="text-muted-foreground">
        {query.data === null && query.error === null
          ? gt`Reading its log`
          : (query.data?.detail ?? check.description ?? gt`This check left no log to read.`)}
      </p>
    );
  }
  const failure = parsePullRequestCheckFailure(log);
  return (
    <div className="flex min-w-0 flex-col gap-1 transition-opacity duration-150 starting:opacity-0">
      {failure.where === null ? null : (
        <p dir="ltr" className="truncate font-mono text-2xs text-muted-foreground">
          {failure.where}
        </p>
      )}
      {failure.title === null ? null : (
        <p dir="auto" className="text-foreground">
          {failure.title}
        </p>
      )}
      {failure.expected === null || failure.received === null ? null : (
        <div dir="ltr" className="overflow-hidden rounded-md font-mono text-2xs">
          <p className="bg-success/10 px-2 py-1 break-words text-success-foreground">
            {gt`Expected: ${{ value: failure.expected }}`}
          </p>
          <p className="bg-destructive/10 px-2 py-1 break-words text-destructive-foreground">
            {gt`Received: ${{ value: failure.received }}`}
          </p>
        </div>
      )}
      {failure.lines.length === 0 ? null : (
        <pre className="max-h-40 overflow-y-auto font-mono text-2xs break-words whitespace-pre-wrap text-muted-foreground">
          {failure.lines.join("\n")}
        </pre>
      )}
    </div>
  );
}

function CheckRow(props: {
  readonly check: PullRequestCheck;
  readonly timeline: PullRequestCheckTimeline;
  readonly open: boolean;
  readonly onToggle: () => void;
}) {
  const m = useMessages();
  const gt = useGT();
  const { check, timeline } = props;
  const span = timeline.spanOf(check);
  const failed = isFailed(check);
  // Not "Running" or "Queued": without a start time the host has said neither.
  const pending = check.status === "pending" && check.startedAt === undefined;
  const content = (
    <>
      <CheckMark check={check} />
      <span dir="auto" className="truncate">
        {check.name}
      </span>
      <span className="relative h-1 min-w-0">
        {span === null ? null : (
          <span
            className={cn(
              "absolute inset-0 transition-[clip-path,background-color] duration-280 ease-out motion-reduce:transition-none",
              "[clip-path:inset(0_calc(100%-max(var(--to),var(--from)+4px))_0_var(--from)_round_2px)]",
              failed ? "bg-destructive" : check.status === "pending" ? "bg-running" : "bg-success",
            )}
            style={
              {
                "--from": `${span.start * 100}%`,
                "--to": `${span.end * 100}%`,
              } as CSSProperties
            }
          />
        )}
      </span>
      <span
        className={cn(
          "text-end tabular-nums",
          failed ? "text-destructive-foreground" : "text-muted-foreground",
        )}
      >
        {span !== null
          ? formatWholeSecondsDuration(span.durationMs, m)
          : pending
            ? gt({ context: "check status" })`Pending`
            : pullRequestCheckStatusLabel(check, m)}
      </span>
    </>
  );
  const className =
    "grid h-7 w-full grid-cols-[--spacing(3.5)_minmax(0,9rem)_minmax(0,1fr)_minmax(2.5rem,auto)] items-center gap-x-2 rounded-md px-2 text-start @max-sm:grid-cols-[--spacing(3.5)_minmax(0,6rem)_minmax(0,1fr)_minmax(2.25rem,auto)]";
  const pressable = "cursor-pointer transition-colors duration-100 hover:bg-foreground/5";
  if (failed) {
    return (
      <button
        type="button"
        aria-expanded={props.open}
        className={cn(className, pressable)}
        onClick={props.onToggle}
      >
        {content}
      </button>
    );
  }
  return check.url === null ? (
    <div className={className}>{content}</div>
  ) : (
    <a href={check.url} target="_blank" rel="noreferrer" className={cn(className, pressable)}>
      {content}
    </a>
  );
}

/** Every check on one shared timeline, with what broke under the one that failed. */
export function CheckRows(props: {
  readonly environmentId: EnvironmentId;
  readonly reference: PullRequestRef;
  readonly headSha: string | undefined;
  readonly headline: string | null;
  readonly checks: ReadonlyArray<PullRequestCheck>;
  /** False while the drawer is shut: nothing is read and no bar moves. */
  readonly active: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const { headSha, headline, active } = props;
  const [showAll, setShowAll] = useState(false);
  // Undefined until the user picks a row: the first failure opens by itself.
  const [picked, setPicked] = useState<string | null | undefined>(undefined);
  // A new commit runs the same checks over, so its rows stay and only the user's picks go.
  const [shownSha, setShownSha] = useState(headSha);
  if (shownSha !== headSha) {
    setShownSha(headSha);
    setShowAll(false);
    setPicked(undefined);
  }
  const checks = inStartOrder(countedPullRequestChecks(props.checks));
  const running = checks.some((check) => check.status === "pending" && check.startedAt);
  const now = useNowSecond(active && running);
  const timeline = pullRequestCheckTimeline(checks, now);
  const openName = picked === undefined ? checks.find(isFailed)?.name : picked;

  const passed = checks.filter((check) => !isFailed(check) && check.status !== "pending");
  const hiddenCount = showAll ? 0 : Math.min(passed.length, Math.max(0, checks.length - MAX_ROWS));
  const hidden = new Set(hiddenCount === 0 ? [] : passed.slice(-hiddenCount));
  const rows = checks
    .filter((check) => !hidden.has(check))
    .map((check, index, shown) => ({
      check,
      // The host may list one name twice; its link changes with every run, so it can't tell them apart.
      key: `${check.name}:${shown.slice(0, index).filter(({ name }) => name === check.name).length}`,
    }));

  return (
    <section className="px-2 pb-3">
      <header className="flex min-w-0 items-baseline gap-2 px-2 pb-1 text-muted-foreground">
        {headSha === undefined ? null : (
          <span dir="ltr" className="font-mono text-2xs">
            {headSha.slice(0, 7)}
          </span>
        )}
        <span dir="auto" className="min-w-0 flex-1 truncate">
          {headline}
        </span>
        {timeline.totalMs === null ? null : (
          <span className="tabular-nums">{formatWholeSecondsDuration(timeline.totalMs, m)}</span>
        )}
      </header>
      <ul className="m-0 list-none p-0">
        {rows.map(({ key, check }) => {
          const open = isFailed(check) && openName === check.name;
          return (
            <li key={key}>
              <CheckRow
                check={check}
                timeline={timeline}
                open={open}
                onToggle={() => setPicked(open ? null : check.name)}
              />
              <AnimatedHeight>
                {open && active ? (
                  <div className="ps-7.5 pe-2 pt-0.5 pb-2">
                    <Failure
                      environmentId={props.environmentId}
                      reference={props.reference}
                      headSha={headSha}
                      check={check}
                    />
                  </div>
                ) : null}
              </AnimatedHeight>
            </li>
          );
        })}
      </ul>
      {hiddenCount === 0 ? null : (
        <button
          type="button"
          className="cursor-pointer rounded-md px-2 py-1 ps-7.5 text-muted-foreground hover:text-foreground"
          onClick={() => setShowAll(true)}
        >
          {gt`${{ count: hiddenCount }} more passed`}
        </button>
      )}
    </section>
  );
}
