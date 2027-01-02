import type { EnvironmentId } from "@oper8/contracts/baseSchemas";
import {
  type O8ReviewLoop,
  type O8ReviewLoopState,
  o8ReviewJustMerged,
} from "@oper8/contracts/o8ReviewLoop";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import { minuteAtom } from "./minuteAtom.ts";

/** Where a merge stands on its way in, in the order a pull request goes through them. */
export type O8MergeStage =
  /** Not in the line yet: its own checks have to pass first. */
  | "checks"
  | "waits"
  | "testing"
  | "going-in"
  /** The host cannot merge it, and takes it out of the line shortly. */
  | "stuck"
  | "merged";

export interface O8QueuedMerge {
  readonly key: string;
  readonly environmentId: EnvironmentId;
  readonly loop: O8ReviewLoop;
  readonly stage: O8MergeStage;
  /** Its place in the line, counted by the host, so what others queued counts too. */
  readonly position: number | null;
  readonly since: string;
}

/** One branch and what goes into it, the next one first and what just went in above that. */
export interface O8MergeQueue {
  readonly key: string;
  readonly repository: string;
  /** Null until the first read of a pull request names it. */
  readonly baseBranch: string | null;
  readonly merges: ReadonlyArray<O8QueuedMerge>;
}

const MOST_MERGED = 2;
const EMPTY: ReadonlyArray<O8MergeQueue> = [];

/** Where a merge that was asked for stands. */
export const o8MergeStageOf = ({
  status,
  waitsForHost,
  mergeQueue,
}: Pick<O8ReviewLoop, "status" | "waitsForHost" | "mergeQueue">): O8MergeStage => {
  if (status === "merged") return "merged";
  if (waitsForHost !== true) return "going-in";
  switch (mergeQueue?.state) {
    case undefined:
      return "checks";
    case "queued":
      return "waits";
    case "awaiting-checks":
      return "testing";
    case "unmergeable":
      return "stuck";
    default:
      return "going-in";
  }
};

/** What is on its way in, and what went in a moment ago, for each branch it goes into. */
export function o8MergeQueuesOf(
  reviews: ReadonlyArray<{ readonly environmentId: EnvironmentId; readonly loop: O8ReviewLoop }>,
  nowMs: number,
): ReadonlyArray<O8MergeQueue> {
  const queues = new Map<string, O8MergeQueue & { readonly merges: Array<O8QueuedMerge> }>();
  const seen = new Set<string>();
  for (const { environmentId, loop } of reviews) {
    if (loop.status !== "merging" && !o8ReviewJustMerged(loop, nowMs)) continue;
    const repository = `${loop.host}/${loop.repository}`.toLowerCase();
    // Two computers can follow the same pull request.
    if (seen.has(`${repository}#${loop.number}`)) continue;
    seen.add(`${repository}#${loop.number}`);
    const key = `${repository}:${loop.baseBranch ?? ""}`;
    const queue = queues.get(key) ?? {
      key,
      repository: loop.repository,
      baseBranch: loop.baseBranch ?? null,
      merges: [],
    };
    queues.set(key, queue);
    queue.merges.push({
      key: `${environmentId}:${loop.id}`,
      environmentId,
      loop,
      stage: o8MergeStageOf(loop),
      position: loop.mergeQueue?.position ?? null,
      since: loop.statusSince ?? loop.updatedAt,
    });
  }
  if (queues.size === 0) return EMPTY;
  return [...queues.values()].map(({ merges, ...queue }) => {
    const bySince = merges.sort((left, right) => left.since.localeCompare(right.since));
    const placeOf = ({ position, stage }: O8QueuedMerge) =>
      position ?? (stage === "checks" ? Number.MAX_SAFE_INTEGER : 0);
    return {
      ...queue,
      merges: [
        ...bySince.filter(({ stage }) => stage === "merged").slice(-MOST_MERGED),
        ...bySince
          .filter(({ stage }) => stage !== "merged")
          .sort((left, right) => placeOf(left) - placeOf(right)),
      ],
    };
  });
}

/** The merge queues of every connected computer. */
export function createO8MergeQueuesAtom(input: {
  readonly connectedEnvironmentIdsAtom: Atom.Atom<ReadonlyArray<EnvironmentId>>;
  readonly openReviewsAtom: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<AsyncResult.AsyncResult<O8ReviewLoopState, unknown>>;
}) {
  return Atom.make((get) =>
    o8MergeQueuesOf(
      get(input.connectedEnvironmentIdsAtom).flatMap((environmentId) =>
        (
          AsyncResult.getOrElse(get(input.openReviewsAtom(environmentId)), () => null)?.loops ?? []
        ).map((loop) => ({ environmentId, loop })),
      ),
      // The minute can be behind a merge that was just made.
      Date.parse(get(minuteAtom)),
    ),
  );
}
