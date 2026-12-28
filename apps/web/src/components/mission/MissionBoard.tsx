import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@oper8/client-runtime/environment";
import {
  projectedSubagentsToRuntime,
  type RuntimeSubagent,
} from "@oper8/client-runtime/state/subagentRuntime";
import type { ChildThreadApproval } from "@oper8/client-runtime/state/thread-requests";
import type { ScopedThreadRef } from "@oper8/contracts/environment";
import type { ProviderDriverKind } from "@oper8/contracts/providerInstance";
import type { ThreadCostRow } from "@oper8/contracts/usage";
import { type EnvironmentId, ThreadId } from "@oper8/contracts/baseSchemas";
import { useNavigate } from "@tanstack/react-router";
import { part, plural, T, useGT, useMessages, Var } from "gt-react";
import { ChevronDownIcon, SquareIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { useSideThreadTrigger } from "../../hooks/useSideThreadTrigger";
import { openSideThread } from "../../lib/sideChatPane";
import { useQuietThreadProjection } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { childThreadApprovalsAtom, threadEnvironment } from "../../state/threads";
import { buildThreadRouteParams } from "../../threadRoutes";
import { cn } from "~/lib/utils";
import { AnimatedHeight } from "../AnimatedHeight";
import { InlineButton } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";
import { useAtomCommand } from "../../state/use-atom-command";
import { AgentElapsed } from "../chat/AgentElapsed";
import { ApprovalAnswer, answersInPlace } from "../chat/ApprovalAnswer";
import {
  ThreadRelationshipIcon,
  threadRelationshipStatusLabel,
} from "../chat/ThreadRelationshipIcon";
import {
  currentMission,
  isStoppedWorker,
  missionWorkerLine,
  type Mission,
} from "./missionBoard.logic";

function formatCost(costUsd: number): string {
  const digits = costUsd > 0 && costUsd < 1 ? 3 : 2;
  return `$${costUsd.toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

const isWorking = (worker: RuntimeSubagent) =>
  worker.status === "running" || worker.status === "pending" || worker.status === "waiting";

/** One agent on one line: state, name, what it is doing, then the clock or the answer it needs. */
function MissionRow(props: {
  readonly environmentId: EnvironmentId;
  readonly title: string;
  readonly worker: RuntimeSubagent | null;
  readonly driver: ProviderDriverKind | undefined;
  readonly cost: ThreadCostRow | undefined;
  readonly approval: ChildThreadApproval | null;
  readonly open: ReturnType<ReturnType<typeof useSideThreadTrigger>> | null;
  /** Null when this worker can't be stopped on its own. */
  readonly stop: (() => void) | null;
  readonly stopping: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const { worker, approval } = props;
  const stopped = worker !== null && isStoppedWorker(worker);
  const failed = worker !== null && worker.status === "failed" && !stopped;
  const working = worker !== null && isWorking(worker);
  const answerHere = approval !== null && answersInPlace(approval);
  const line =
    approval !== null
      ? approval.approval.detail || approval.approval.requestKind
      : worker === null
        ? null
        : (missionWorkerLine(worker) ??
          (stopped ? gt`Stopped` : threadRelationshipStatusLabel(worker.status, m)));
  const body = (
    <>
      {approval !== null ? (
        <span aria-hidden className="mx-1 size-1.5 shrink-0 rounded-full bg-warning" />
      ) : worker === null ? null : (
        <ThreadRelationshipIcon
          driver={props.driver}
          status={stopped ? "cancelled" : worker.status}
        />
      )}
      <span className="max-w-1/2 shrink-0 truncate text-sm font-medium">{props.title}</span>
      <span
        className={cn(
          "min-w-0 flex-1 truncate text-xs",
          failed ? "text-destructive" : "text-muted-foreground",
        )}
      >
        {line}
      </span>
    </>
  );
  const bodyClass = cn(
    "flex min-w-0 flex-1 items-center gap-2 self-stretch text-left",
    !working && approval === null && !failed ? "opacity-70" : null,
  );
  return (
    <li className="group/row relative flex h-8 items-center gap-2 rounded-xl pr-1.5 pl-3 transition-[background-color,opacity,translate] duration-200 focus-within:bg-accent/50 hover:bg-accent/50 starting:translate-y-1 starting:opacity-0">
      {props.open === null ? (
        <div className={bodyClass}>{body}</div>
      ) : (
        <button
          type="button"
          className={cn(
            bodyClass,
            "cursor-pointer rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:ring-inset",
          )}
          {...props.open}
        >
          {body}
        </button>
      )}
      {props.cost === undefined ? null : (
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
          {formatCost(props.cost.costUsd)}
        </span>
      )}
      {worker === null ? null : (
        <span
          className={cn(
            "shrink-0 text-xs text-muted-foreground tabular-nums transition-opacity duration-150",
            // The stop control takes the clock's place while the row is hovered or focused.
            props.stop === null || approval !== null
              ? null
              : "group-focus-within/row:opacity-0 group-hover/row:opacity-0 [@media(hover:none)]:opacity-0",
          )}
        >
          <AgentElapsed environmentId={props.environmentId} agent={worker} compact />
        </span>
      )}
      {approval === null ? null : answerHere ? (
        <span className="flex shrink-0 items-center gap-1.5">
          <ApprovalAnswer entry={approval} title={props.title} />
        </span>
      ) : props.open === null ? null : (
        <InlineButton {...props.open}>
          <T>Review</T>
        </InlineButton>
      )}
      {props.stop === null || approval !== null ? null : (
        <button
          type="button"
          aria-label={gt`Stop ${{ title: props.title }}`}
          disabled={props.stopping}
          className="absolute right-1.5 flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground opacity-0 transition-opacity duration-150 outline-none group-focus-within/row:opacity-100 group-hover/row:opacity-100 hover:bg-destructive/15 hover:text-destructive focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:ring-inset [@media(hover:none)]:opacity-100"
          onClick={props.stop}
        >
          {props.stopping ? (
            <Spinner aria-hidden size="xs" />
          ) : (
            <SquareIcon aria-hidden className="size-3 fill-current" />
          )}
        </button>
      )}
    </li>
  );
}

function MissionSummary(props: {
  readonly mission: Mission | null;
  readonly agents: number;
  readonly waiting: number;
  readonly cost: number | null;
}) {
  const gt = useGT();
  const { mission } = props;
  const working = Math.max(0, (mission?.working ?? 0) - props.waiting);
  return (
    <span className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden text-xs whitespace-nowrap text-muted-foreground">
      {props.waiting > 0 ? (
        <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-warning" />
      ) : null}
      <span className="font-medium text-foreground">
        {gt`${plural({ count: props.agents }, { one: part`${{ count: props.agents }} agent`, other: part`${{ count: props.agents }} agents` })}`}
      </span>
      {props.waiting > 0 ? (
        <span className="text-warning">
          <T>
            <Var>{props.waiting}</Var> waiting on you
          </T>
        </span>
      ) : null}
      {working > 0 ? (
        <span className="text-info">
          <T>
            <Var>{working}</Var> working
          </T>
        </span>
      ) : null}
      {mission !== null && mission.done > 0 ? (
        <span>
          <T>
            <Var>{mission.done}</Var> done
          </T>
        </span>
      ) : null}
      {mission !== null && mission.stopped > 0 ? (
        <span>
          <T>
            <Var>{mission.stopped}</Var> stopped
          </T>
        </span>
      ) : null}
      {mission !== null && mission.failed > 0 ? (
        <span className="text-destructive">
          <T>
            <Var>{mission.failed}</Var> failed
          </T>
        </span>
      ) : null}
      {props.cost === null ? null : <span className="tabular-nums">{formatCost(props.cost)}</span>}
    </span>
  );
}

/**
 * oper8's mission board: this thread's agents, one line each, above the composer until half an
 * hour after the round ends. An agent that needs an answer takes it on its own line. Layout
 * after Phil Pitus's "session splitting" concept (x.com/pitus_/status/2117996639441113167).
 */
export function MissionBoard({ threadRef }: { threadRef: ScopedThreadRef | null }) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const trigger = useSideThreadTrigger();
  const projection = useQuietThreadProjection(threadRef)?.projection ?? null;
  const approvals = useAtomValue(childThreadApprovalsAtom(threadRef));
  // Read once per mount: live status comes from the projection, the clock only retires old rounds.
  const [now] = useState(() => Date.now());
  const [collapsed, setCollapsed] = useState<boolean | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const interruptTurn = useAtomCommand(threadEnvironment.interruptTurn);
  const [stoppingId, setStoppingId] = useState<string | null>(null);
  const projected = projection?.subagents ?? [];
  const mission = currentMission(
    projectedSubagentsToRuntime(projected),
    now,
    new Map(projected.map((subagent) => [subagent.id as string, subagent.runId])),
  );
  const shown =
    threadRef !== null && (approvals.length > 0 || (mission !== null && mission.id !== dismissed));
  const costs = useEnvironmentQuery(
    shown && mission !== null
      ? serverEnvironment.threadCosts({
          environmentId: threadRef.environmentId,
          input: { sinceTime: new Date(mission.startedAt).toISOString(), limit: 200 },
        })
      : null,
    m,
  );
  if (!shown) return null;
  const costByThread = new Map((costs.data?.rows ?? []).map((row) => [row.threadId, row]));
  const projectedById = new Map(projected.map((subagent) => [subagent.id as string, subagent]));
  // The same rule as the thread's details panel: an app-owned worker, or a Claude task the
  // provider can still name, while it is going.
  const stopOf = (worker: RuntimeSubagent) => {
    const agent = projectedById.get(worker.id);
    if (agent === undefined || !isWorking(worker) || worker.startedAt === null) return null;
    const nativeStoppable =
      agent.origin === "provider_native" &&
      agent.driver === "claudeAgent" &&
      agent.runId !== null &&
      agent.nativeTaskRef?.strength === "strong" &&
      agent.nativeTaskRef.nativeId !== null;
    if (agent.origin !== "app_owned" && !nativeStoppable) return null;
    return async () => {
      if (stoppingId !== null) return;
      setStoppingId(agent.id);
      const result = await interruptTurn({
        environmentId: threadRef.environmentId,
        input: { threadId: agent.threadId, subagentId: agent.id },
      });
      setStoppingId(null);
      if (result._tag === "Failure") {
        toastManager.add({
          type: "error",
          title: gt`Could not stop ${{ title: worker.title }}`,
        });
      }
    };
  };
  const workers = mission?.workers ?? [];
  const workerCosts = workers.flatMap((worker) => {
    const row = worker.childThreadId === null ? undefined : costByThread.get(worker.childThreadId);
    return row === undefined ? [] : [row.costUsd];
  });
  const total = workerCosts.length === 0 ? null : workerCosts.reduce((sum, cost) => sum + cost, 0);
  const approvalByThread = new Map(
    approvals.map((entry) => [entry.thread.threadId as string, entry]),
  );
  const workerThreads = new Set(workers.flatMap((worker) => worker.childThreadId ?? []));
  // A child thread can ask without being one of this round's agents; it still gets a line.
  const others = approvals.filter(
    (entry, index) =>
      !workerThreads.has(entry.thread.threadId) &&
      approvals.findIndex((other) => other.thread.threadId === entry.thread.threadId) === index,
  );
  const waiting =
    others.length +
    workers.filter(
      (worker) => worker.childThreadId !== null && approvalByThread.has(worker.childThreadId),
    ).length;
  const openThread = (childId: string) =>
    trigger((intent) =>
      openSideThread({
        threadRef: scopeThreadRef(threadRef.environmentId, ThreadId.make(childId)),
        panelRef: threadRef,
        intent,
        navigate: (target) =>
          void navigate({
            to: "/$environmentId/$threadId",
            params: buildThreadRouteParams(target),
          }),
      }),
    );
  const idle = (mission?.working ?? 0) === 0 && waiting === 0;
  // Open while agents are out or asking; a finished round folds to its summary line.
  const folded = collapsed ?? idle;
  return (
    <section
      aria-label={gt`Mission`}
      className="mb-2 rounded-2xl border border-border bg-background/60 backdrop-blur-md"
      data-slot="mission-board"
    >
      <div className="flex items-center gap-1 py-1 pr-1.5 pl-4">
        <button
          type="button"
          aria-expanded={!folded}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 py-1 text-left"
          onClick={() => setCollapsed(!folded)}
        >
          <MissionSummary
            mission={mission}
            agents={workers.length + others.length}
            waiting={waiting}
            cost={total}
          />
          <ChevronDownIcon
            aria-hidden
            className={cn(
              "size-4 shrink-0 text-muted-foreground transition-transform duration-200",
              folded ? "-rotate-90" : null,
            )}
          />
        </button>
        {mission !== null && idle ? (
          <button
            type="button"
            aria-label={gt`Dismiss mission`}
            className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
            onClick={() => setDismissed(mission.id)}
          >
            <XIcon aria-hidden className="size-3.5" />
          </button>
        ) : null}
      </div>
      <AnimatedHeight>
        {folded ? null : (
          <ul className="m-0 flex list-none flex-col px-1 pb-1">
            {workers.map((worker) => {
              const childId = worker.childThreadId;
              const stop = stopOf(worker);
              return (
                <MissionRow
                  key={worker.id}
                  environmentId={threadRef.environmentId}
                  title={worker.title}
                  worker={worker}
                  driver={projectedById.get(worker.id)?.driver}
                  cost={childId === null ? undefined : costByThread.get(childId)}
                  approval={childId === null ? null : (approvalByThread.get(childId) ?? null)}
                  stop={stop === null ? null : () => void stop()}
                  stopping={stoppingId === worker.id}
                  open={childId === null ? null : openThread(childId)}
                />
              );
            })}
            {others.map((entry) => (
              <MissionRow
                key={entry.thread.threadId}
                environmentId={threadRef.environmentId}
                title={entry.title}
                worker={null}
                driver={undefined}
                cost={undefined}
                approval={entry}
                stop={null}
                stopping={false}
                open={openThread(entry.thread.threadId)}
              />
            ))}
          </ul>
        )}
      </AnimatedHeight>
    </section>
  );
}
