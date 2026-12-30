import type { EnvironmentId, ProjectId } from "@oper8/contracts/baseSchemas";
import type { ScopedThreadRef } from "@oper8/contracts/environment";
import type { O8CustomerReport, O8CustomerReportsState } from "@oper8/contracts/o8CustomerReports";
import { currentO8Job, type O8Job, type O8JobLineState } from "@oper8/contracts/o8JobLine";
import type { O8MailItem, O8MailState } from "@oper8/contracts/o8Mail";
import type { O8ReviewLoop, O8ReviewLoopState } from "@oper8/contracts/o8ReviewLoop";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import { dismissedO8ReviewsAtom, groupO8Reviews, isO8ReviewDismissed } from "../o8Reviews.ts";
import { minuteAtom } from "./minuteAtom.ts";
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
  /** When it began to wait. */
  readonly since: string | null;
}

interface InProject extends Waits {
  readonly projectId: ProjectId;
}

interface InChat extends InProject {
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
  | (InProject & { readonly kind: "job"; readonly job: O8Job; readonly behind: number })
  | (InProject & { readonly kind: "review"; readonly loop: O8ReviewLoop })
  /** What a customer of a site says is broken. */
  | (InProject & { readonly kind: "report"; readonly report: O8CustomerReport })
  | (Waits & { readonly kind: "mail"; readonly item: O8MailItem });

export type O8NeedOf<Kind extends O8Need["kind"]> = Extract<O8Need, { readonly kind: Kind }>;

const LONGEST_TITLE = 120;

/** The question itself, when it is the only one and reads as a title. */
export const o8QuestionTitle = ({ questions }: O8NeedOf<"question">["request"]) => {
  const [first] = questions;
  return questions.length === 1 &&
    first !== undefined &&
    first.question.length <= LONGEST_TITLE &&
    !/[\n`*#|[\]]/.test(first.question)
    ? first.question
    : null;
};

/** A waiting agent first, then a line that holds up other work, people, and what can be merged. */
const RANK: Record<O8Need["kind"], number> = {
  approval: 0,
  question: 0,
  chat: 0,
  job: 1,
  report: 2,
  mail: 3,
  review: 4,
};

/** A chat put away does not ask, and its requests are not loaded. */
const isListed = (shell: EnvironmentThreadShell, now: string) =>
  shell.archivedAt === null && !effectiveSnoozed(shell, { now });

const asks = (shell: EnvironmentThreadShell) =>
  shell.hasPendingApprovals || shell.hasPendingUserInput;

/** What waits in the chats and in the work the chats handed out, the longest wait first. */
function createO8ChatNeedsAtom(input: {
  readonly threadShellsAtom: Atom.Atom<ReadonlyArray<EnvironmentThreadShell>>;
  readonly childThreadInputsAtom: (
    ref: ScopedThreadRef,
  ) => Atom.Atom<ReadonlyArray<EnvironmentThreadShell>>;
  readonly pendingRequestsAtom: (ref: ScopedThreadRef) => Atom.Atom<PendingThreadRequests | null>;
}) {
  return Atom.make((get): ReadonlyArray<O8Need> => {
    const needs = new Map<string, O8Need>();
    const add = (shell: EnvironmentThreadShell) => {
      const { environmentId, projectId, title } = shell;
      const thread = { environmentId, threadId: shell.id };
      const inChat = { environmentId, projectId, thread, title };
      // Only a chat that asks for something needs a detail subscription.
      const requests = asks(shell) ? get(input.pendingRequestsAtom(thread)) : null;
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
    const now = get(minuteAtom);
    for (const shell of get(input.threadShellsAtom)) {
      if (!isListed(shell, now)) continue;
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

const subjectOf = (need: O8Need) => {
  switch (need.kind) {
    case "approval":
      return need.approval;
    case "question":
      return need.request;
    case "chat":
      return need.waitsFor.join("\n");
    case "job":
      return need.job;
    case "review":
      return need.loop;
    case "report":
      return need.report;
    case "mail":
      return need.item;
  }
};

const sameNeed = (left: O8Need, right: O8Need | undefined) =>
  left.key === right?.key &&
  left.since === right.since &&
  subjectOf(left) === subjectOf(right) &&
  ("title" in left ? left.title : null) === ("title" in right ? right.title : null) &&
  ("behind" in left ? left.behind : 0) === ("behind" in right ? right.behind : 0);

/** What holds up one chat. */
export const o8NeedIn = (needs: ReadonlyArray<O8Need>, thread: ScopedThreadRef) =>
  needs.find(
    (need) =>
      "thread" in need &&
      need.thread.threadId === thread.threadId &&
      need.thread.environmentId === thread.environmentId,
  );

type O8NeedsInput = Parameters<typeof createO8ChatNeedsAtom>[0] & {
  readonly connectedEnvironmentIdsAtom: Atom.Atom<ReadonlyArray<EnvironmentId>>;
  readonly linesAtom: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<AsyncResult.AsyncResult<O8JobLineState, unknown>>;
  readonly openReviewsAtom: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<AsyncResult.AsyncResult<O8ReviewLoopState, unknown>>;
  readonly reportsAtom: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<AsyncResult.AsyncResult<O8CustomerReportsState, unknown>>;
  readonly mailAtom: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<AsyncResult.AsyncResult<O8MailState, unknown>>;
};

/** False while a computer still has to say what waits there: an empty list then means nothing. */
export function createO8NeedsKnownAtom({
  chatsKnownAtom,
  ...input
}: O8NeedsInput & { readonly chatsKnownAtom: Atom.Atom<boolean> }) {
  return Atom.make((get) => {
    const environments = get(input.connectedEnvironmentIdsAtom);
    const now = get(minuteAtom);
    return (
      environments.length > 0 &&
      get(chatsKnownAtom) &&
      get(input.threadShellsAtom).every(
        (shell) =>
          !asks(shell) ||
          !isListed(shell, now) ||
          get(
            input.pendingRequestsAtom({
              environmentId: shell.environmentId,
              threadId: shell.id,
            }),
          ) !== null,
      ) &&
      environments.every(
        (environmentId) =>
          !AsyncResult.isInitial(get(input.linesAtom(environmentId))) &&
          !AsyncResult.isInitial(get(input.openReviewsAtom(environmentId))) &&
          !AsyncResult.isInitial(get(input.reportsAtom(environmentId))) &&
          !AsyncResult.isInitial(get(input.mailAtom(environmentId))),
      )
    );
  });
}

/** Everything that waits for the owner on every connected computer, the most urgent first. */
export function createO8NeedsAtom({
  threadShellsAtom,
  childThreadInputsAtom,
  pendingRequestsAtom,
  ...input
}: O8NeedsInput) {
  const chatNeedsAtom = createO8ChatNeedsAtom({
    threadShellsAtom,
    childThreadInputsAtom,
    pendingRequestsAtom,
  });
  // A chat's row changes with every step its agent takes; what it waits for seldom does.
  let previous: ReadonlyArray<O8Need> = [];
  return Atom.make((get): ReadonlyArray<O8Need> => {
    const environments = get(input.connectedEnvironmentIdsAtom);
    const stopped = environments.flatMap((environmentId) =>
      // A computer that cannot answer counts as having nothing.
      (AsyncResult.getOrElse(get(input.linesAtom(environmentId)), () => null)?.lines ?? []).flatMap(
        (line): ReadonlyArray<O8Need> => {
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
        },
      ),
    );
    const dismissed = get(dismissedO8ReviewsAtom);
    const open = environments.flatMap((environmentId) =>
      (AsyncResult.getOrElse(get(input.openReviewsAtom(environmentId)), () => null)?.loops ?? [])
        .filter((loop) => !isO8ReviewDismissed(dismissed, loop))
        .map((loop) => ({ environmentId, loop })),
    );
    const reviews = groupO8Reviews(open, []).waiting.map(({ environmentId, loop }): O8Need => ({
      kind: "review",
      key: `review:${environmentId}:${loop.id}`,
      environmentId,
      projectId: loop.projectId,
      since: loop.statusSince ?? loop.updatedAt,
      loop,
    }));
    const reports = environments.flatMap((environmentId) =>
      (AsyncResult.getOrElse(get(input.reportsAtom(environmentId)), () => null)?.reports ?? [])
        .filter((report) => report.status === "new")
        .map((report): O8Need => ({
          kind: "report",
          key: `report:${environmentId}:${report.projectId}:${report.id}:${report.attempt}`,
          environmentId,
          projectId: report.projectId,
          since: report.at,
          report,
        })),
    );
    // Two computers can read the same mailbox.
    const mail = new Map<string, O8Need>();
    for (const environmentId of environments) {
      const items =
        AsyncResult.getOrElse(get(input.mailAtom(environmentId)), () => null)?.items ?? [];
      for (const item of items) {
        if (mail.has(item.id)) continue;
        const key = `mail:${environmentId}:${item.id}:${item.at}`;
        mail.set(item.id, { kind: "mail", key, environmentId, since: item.at, item });
      }
    }
    const next = [...get(chatNeedsAtom), ...stopped, ...reviews, ...reports, ...mail.values()].sort(
      (left, right) => RANK[left.kind] - RANK[right.kind],
    );
    if (
      next.length !== previous.length ||
      !next.every((need, index) => sameNeed(need, previous[index]))
    )
      previous = next;
    return previous;
  });
}
