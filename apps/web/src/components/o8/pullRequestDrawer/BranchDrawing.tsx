import type { PullRequestConflicts } from "@oper8/contracts/pullRequest";
import { useGT } from "gt-react";
import { useLayoutEffect, useRef, useState } from "react";

import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import { SharedTooltipTrigger } from "../../ui/shared-tooltip";

const MAIN_Y = 12;
const BRANCH_Y = 40;
const HEIGHT = 50;
const MAX_COMMITS = 6;
const MAX_BASE_COMMITS = 3;

export type BranchDrawingState =
  | "conflicts"
  | "resolving"
  | "open"
  | "ready"
  | "merging"
  | "merged";

/** The base as one line, the branch below it, and the way back that a conflict blocks. */
export function BranchDrawing(props: {
  readonly state: BranchDrawingState;
  readonly headBranch: string;
  readonly baseBranch: string;
  /** Commits of the branch's own; null until they are read. */
  readonly commits: number | null;
  /** Commits the base gained since; undefined when the host does not count them. */
  readonly behindBy: number | undefined;
  /** The branch already took the base in. */
  readonly baseMerged: boolean;
}) {
  const gt = useGT();
  const { state, headBranch, baseBranch, commits, baseMerged } = props;
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- measures the drawing's box so its curves keep their shape at any width
  useLayoutEffect(() => {
    const element = ref.current;
    if (element === null) return;
    const measure = () => setWidth(element.clientWidth);
    measure();
    return observeResize([element], measure);
  }, []);

  const joins = state === "resolving" || baseMerged;
  const conflicting = state === "conflicts" || state === "resolving";
  const merged = state === "merged";
  const landing = merged || state === "merging";
  const drawnCommits = Math.min(MAX_COMMITS, commits ?? 0);
  // A conflict or a merge of the base proves it moved, even when the host does not say how far.
  const baseMoved = Math.min(
    MAX_BASE_COMMITS,
    Math.max(props.behindBy ?? 0, conflicting || joins ? 1 : 0),
  );
  // Taking the base in leaves nothing to be behind by, but those commits are still on it.
  const [baseSeen, setBaseSeen] = useState(baseMoved);
  if (baseMoved > baseSeen) setBaseSeen(baseMoved);
  const drawnBase = joins ? Math.max(baseMoved, baseSeen) : baseMoved;

  const left = 5;
  const end = width - 9;
  const at = (share: number) => left + (end - left) * share;
  const fork = at(0.1);
  const firstCommit = at(0.24);
  // Fixed, so nothing moves when the commits are read or the base joins.
  const tip = at(0.6);
  const commitXs = Array.from(
    { length: drawnCommits },
    (_, index) => tip - ((tip - firstCommit) * index) / Math.max(1, drawnCommits - 1),
  );
  const joinX = at(0.76);
  const leave = joins ? joinX : tip;
  const lastBase = at(0.62);
  const baseXs = Array.from(
    { length: drawnBase },
    (_, index) => lastBase - (drawnBase - 1 - index) * (end - left) * 0.13,
  );
  const curve = (fromX: number, fromY: number, toX: number, toY: number) => {
    const middle = (fromX + toX) / 2;
    return `M${fromX} ${fromY}C${middle} ${fromY} ${middle} ${toY} ${toX} ${toY}`;
  };
  const wayBack = curve(leave, BRANCH_Y, end - 6, MAIN_Y);

  const ease =
    "transition-[stroke,fill,opacity] duration-280 ease-out motion-reduce:transition-none";
  const branchStroke = merged ? "stroke-merged" : "stroke-running";
  const branchFill = merged ? "fill-merged" : "fill-running";
  const endStroke = merged
    ? "stroke-merged"
    : conflicting
      ? "stroke-warning"
      : state === "ready" || state === "merging"
        ? "stroke-success"
        : "stroke-muted-foreground/60";
  const endFill = merged
    ? "fill-merged"
    : conflicting
      ? "fill-warning"
      : state === "ready" || state === "merging"
        ? "fill-success"
        : "fill-muted-foreground/60";

  return (
    <div className="px-2">
      <div ref={ref} dir="ltr" aria-hidden style={{ height: HEIGHT }}>
        {width === 0 ? null : (
          <svg width={width} height={HEIGHT} fill="none" strokeWidth={1.5} strokeLinecap="round">
            <path
              d={`M${left} ${MAIN_Y}H${baseXs.at(-1) ?? fork}`}
              className="stroke-muted-foreground/45"
            />
            <path
              d={`M${baseXs.at(-1) ?? fork} ${MAIN_Y}H${end - 6}`}
              className="stroke-muted-foreground/20"
            />
            <path
              d={`${curve(fork, MAIN_Y, firstCommit, BRANCH_Y)}H${joins ? joinX : tip}`}
              className={cn(ease, branchStroke)}
            />
            {joins && baseXs.length > 0 ? (
              <path
                d={curve(baseXs.at(-1)!, MAIN_Y, joinX, BRANCH_Y)}
                pathLength={1}
                strokeDasharray={1}
                strokeDashoffset={0}
                className={cn(
                  merged ? "stroke-merged" : "stroke-muted-foreground/45",
                  "transition-[stroke,stroke-dashoffset] duration-280 ease-out motion-reduce:transition-none starting:[stroke-dashoffset:1]",
                )}
              />
            ) : null}
            <path
              d={wayBack}
              strokeDasharray="3 4"
              className={cn(ease, endStroke, merged && "opacity-0")}
            />
            <path
              d={wayBack}
              pathLength={1}
              strokeDasharray="1 1.1"
              strokeDashoffset={landing ? 0 : 1.05}
              className={cn(
                "stroke-merged",
                "transition-[stroke-dashoffset,opacity] duration-280 ease-out motion-reduce:transition-none",
                !landing && "opacity-0",
              )}
            />
            {[left, fork, ...baseXs].map((x) => (
              <circle key={x} cx={x} cy={MAIN_Y} r={2.5} className="fill-muted-foreground" />
            ))}
            {commitXs.map((x) => (
              <circle
                key={x}
                cx={x}
                cy={BRANCH_Y}
                r={2.5}
                className={cn(ease, branchFill, "starting:opacity-0")}
              />
            ))}
            {joins ? (
              <circle
                cx={joinX}
                cy={BRANCH_Y}
                r={3.25}
                className={cn(
                  ease,
                  branchStroke,
                  "fill-(--chat-composer-attached-surface) starting:opacity-0",
                  state === "resolving" && "[stroke-dasharray:2_2.6]",
                )}
              />
            ) : null}
            <circle cx={end} cy={MAIN_Y} r={6} className={cn(ease, endFill)} />
            <g
              key={conflicting ? "blocked" : "clear"}
              className={cn(ease, "stroke-(--chat-composer-attached-surface) starting:opacity-0")}
            >
              {conflicting ? (
                <path d={`M${end} ${MAIN_Y - 2.75}v2.75m0 2.7v.05`} />
              ) : (
                <path d={`m${end - 2.5} ${MAIN_Y + 0.2} 1.75 1.75 3.25-3.6`} />
              )}
            </g>
          </svg>
        )}
      </div>
      <p className="flex min-w-0 items-baseline gap-1.5 font-mono text-2xs text-muted-foreground">
        <span dir="ltr" className={cn("truncate", merged && "text-merged")}>
          {headBranch}
        </span>
        <span aria-hidden>→</span>
        <span dir="ltr" className="shrink-0">
          {baseBranch}
        </span>
        <span className="sr-only">
          {conflicting
            ? gt`This branch conflicts with ${{ base: baseBranch }}.`
            : merged
              ? gt`This branch is merged into ${{ base: baseBranch }}.`
              : null}
        </span>
      </p>
    </div>
  );
}

/** Where the two branches disagree. A file's count turns into a check once its conflicts are gone. */
export function ConflictFiles(props: {
  readonly files: NonNullable<PullRequestConflicts["files"]>;
  readonly onOpenFile: ((path: string) => void) | null;
}) {
  const gt = useGT();
  const { files, onOpenFile } = props;
  return (
    <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0 px-2 pt-2.5">
      {files.map(({ path, count, resolved }) => {
        const chip = (
          <>
            <span dir="auto" className="max-w-48 truncate">
              {path.slice(path.lastIndexOf("/") + 1)}
            </span>
            <span
              key={resolved ? "resolved" : "open"}
              className="grid min-w-3 place-items-center transition-[opacity,scale] duration-200 ease-out motion-reduce:transition-none starting:scale-75 starting:opacity-0"
            >
              {resolved ? (
                <svg
                  aria-label={gt`Resolved`}
                  viewBox="0 0 12 12"
                  fill="none"
                  strokeWidth={1.75}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="size-3"
                >
                  <path
                    d="M2.5 6.4 4.9 8.6 9.5 3.6"
                    pathLength={12}
                    strokeDasharray={12}
                    className="animate-check-draw stroke-success motion-reduce:animate-none"
                  />
                </svg>
              ) : (
                <span className="text-warning-foreground tabular-nums">{count}</span>
              )}
            </span>
          </>
        );
        const className =
          "flex h-6 items-center gap-1.5 rounded-md bg-foreground/5 px-2 font-mono text-2xs";
        return (
          <li key={path}>
            {onOpenFile === null ? (
              <SharedTooltipTrigger label={path} render={<span className={className} />}>
                {chip}
              </SharedTooltipTrigger>
            ) : (
              <SharedTooltipTrigger
                label={path}
                render={
                  <button
                    type="button"
                    className={cn(
                      className,
                      "cursor-pointer transition-colors duration-100 hover:bg-foreground/10",
                    )}
                    onClick={() => onOpenFile(path)}
                  />
                }
              >
                {chip}
              </SharedTooltipTrigger>
            )}
          </li>
        );
      })}
    </ul>
  );
}
