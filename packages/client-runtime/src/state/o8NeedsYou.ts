import type { EnvironmentId, ProjectId } from "@oper8/contracts/baseSchemas";
import type { ScopedThreadRef } from "@oper8/contracts/environment";
import { currentO8Job, type O8Job, type O8JobLine } from "@oper8/contracts/o8JobLine";
import type { O8ReviewLoop } from "@oper8/contracts/o8ReviewLoop";
import * as Atom from "effect/reactivity/Atom";

import { type EnvironmentO8Review, groupO8Reviews } from "../o8Reviews.ts";
import { threadKey } from "./entities.ts";
import type { EnvironmentThreadShell } from "./models.ts";
import type {
  PendingThreadRequests,
  ThreadPendingApproval,
  ThreadPendingUserInput,
} from "./threadRequests.ts";
import { effectiveSnoozed } from "./threadSettled.ts";

interface Waits {
  readonly key: string;
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  /** When it began to wait. */
  readonly since: string | null;
}

interface InChat extends Waits {
  readonly thread: ScopedThreadRef;
  /** The chat's own title. */
  readonly title: string;
}

/** One thing that goes no further until the owner decides or answers. */
export type O8Need =
  | (InChat & { readonly kind: "approval"; readonly approval: ThreadPendingApproval })
  | (InChat & { readonly kind: "question"; readonly request: ThreadPendingUserInput })
  /** Something outside the chat that only a person can do, such as signing in. */
  | (InChat & { readonly kind: "chat"; readonly waitsFor: ReadonlyArray<string> })
  | (Waits & { readonly kind: "job"; readonly job: O8Job; readonly behind: number })
  | (Waits & { readonly kind: "review"; readonly loop: O8ReviewLoop });

export type O8NeedOf<Kind extends O8Need["kind"]> = Extract<O8Need, { readonly kind: Kind }>;

/** A waiting agent first, then a line that holds up other work, then what can be merged. */
const RANK: Record<O8Need["kind"], number> = {
  approval: 0,
  question: 0,
  chat: 0,
  job: 1,
  review: 2,
};

/** What waits in the chats and in the work the chats handed out, the longest wait first. */
export function createO8ChatNeedsAtom(input: {
  readonly threadShellsAtom: Atom.Atom<ReadonlyArray<EnvironmentThreadShell>>;
  readonly childThreadInputsAtom: (
    ref: ScopedThreadRef,
  ) => Atom.Atom<ReadonlyArray<EnvironmentThreadShell>>;
  readonly pendingRequestsAtom: (ref: ScopedThreadRef) => Atom.Atom<PendingThreadRequests | null>;
  /** Ticks, so a chat that was put off comes back when its time is up. */
  readonly nowAtom: Atom.Atom<string>;
}) {
  return Atom.make((get): ReadonlyArray<O8Need> => {
    const needs = new Map<string, O8Need>();
    const add = (shell: EnvironmentThreadShell) => {
      const { environmentId, projectId, title } = shell;
      const thread = { environmentId, threadId: shell.id };
      const inChat = { environmentId, projectId, thread, title };
      // Only a chat that asks for something needs a detail subscription.
      const requests =
        shell.hasPendingApprovals || shell.hasPendingUserInput
          ? get(input.pendingRequestsAtom(thread))
          : null;
      for (const approval of requests?.approvals ?? []) {
        const key = `approval:${threadKey(thread)}:${approval.requestId}`;
        needs.set(key, { ...inChat, kind: "approval", key, since: approval.createdAt, approval });
      }
      for (const request of requests?.userInputs ?? []) {
        const key = `question:${threadKey(thread)}:${request.requestId}`;
        needs.set(key, { ...inChat, kind: "question", key, since: request.createdAt, request });
      }
      const waits = shell.pendingBackgroundTasks.filter((task) => task.needsUserAction === true);
      if (waits.length === 0) return;
      const key = `chat:${threadKey(thread)}`;
      needs.set(key, {
        ...inChat,
        kind: "chat",
        key,
        since:
          waits.map((task) => task.needsUserActionAt ?? null).find((at) => at !== null) ?? null,
        waitsFor: waits.flatMap((task) => task.description ?? []),
      });
    };
    const now = get(input.nowAtom);
    for (const shell of get(input.threadShellsAtom)) {
      if (shell.archivedAt !== null || effectiveSnoozed(shell, { now })) continue;
      add(shell);
      if (shell.pendingSubagentRequest == null) continue;
      const thread = { environmentId: shell.environmentId, threadId: shell.id };
      for (const child of get(input.childThreadInputsAtom(thread))) add(child);
    }
    return [...needs.values()].sort((left, right) =>
      (left.since ?? "").localeCompare(right.since ?? ""),
    );
  });
}

/** Everything that waits for the owner, the most urgent first. */
export function o8Needs(input: {
  readonly chats: ReadonlyArray<O8Need>;
  readonly lines: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly line: O8JobLine;
  }>;
  readonly reviews: ReadonlyArray<EnvironmentO8Review>;
}): ReadonlyArray<O8Need> {
  const stopped = input.lines.flatMap(({ environmentId, line }): ReadonlyArray<O8Need> => {
    const job = currentO8Job(line);
    if (job?.status !== "stopped") return [];
    return [
      {
        kind: "job",
        key: `job:${environmentId}:${job.id}:${job.attempt}`,
        environmentId,
        projectId: line.projectId,
        since: job.endedAt,
        job,
        behind: line.jobs.filter(({ status }) => status === "waiting").length,
      },
    ];
  });
  const reviews = groupO8Reviews(input.reviews, []).waiting.map(
    ({ environmentId, loop }): O8Need => ({
      kind: "review",
      key: `review:${environmentId}:${loop.id}`,
      environmentId,
      projectId: loop.projectId,
      since: loop.updatedAt,
      loop,
    }),
  );
  return [...input.chats, ...stopped, ...reviews].sort(
    (left, right) => RANK[left.kind] - RANK[right.kind],
  );
}
