/**
 * What belongs to the work rather than to the chat: messages that still wait, schedules, held
 * jobs, open pull requests and issues. It follows the work into the fresh chat.
 */
import { CommandId, MessageId, type ThreadId } from "@oper8/contracts/baseSchemas";
import type {
  OrchestrationV2ConversationMessage,
  OrchestrationV2Run,
  OrchestrationV2ThreadShell,
} from "@oper8/contracts/orchestrationV2";
import * as Effect from "effect/Effect";

import {
  isAutomaticCompletionRun,
  queuedRunsInDeliveryOrder,
} from "../orchestration-v2/QueuedRunOrder.ts";
import type * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import type * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";

type Threads = ThreadManagement.ThreadManagementService["Service"];

const waitingIn = Effect.fn("O8Brief.waitingIn")(function* (threads: Threads, threadId: ThreadId) {
  const { runs } = yield* threads.getThreadRecords(threadId, ["runs"], { runStatuses: ["queued"] });
  if (runs.length === 0) return { runs, messages: [] };
  const { messages } = yield* threads.getThreadRecords(threadId, ["messages"], {
    messageIds: runs.map(({ userMessageId }) => userMessageId),
  });
  return { runs, messages };
});

/** An answer from a helper, or news of a pull request, that only this chat can take in. */
export const waitsForAnAnswer = (threads: Threads, threadId: ThreadId) =>
  Effect.map(waitingIn(threads, threadId), (waiting) =>
    waiting.runs.some((run) => isAutomaticCompletionRun(waiting, run)),
  );

const sameMessage = (run: OrchestrationV2Run, message: OrchestrationV2ConversationMessage) => ({
  text: message.text,
  attachments: message.attachments,
  createdBy: message.createdBy,
  creationSource: message.creationSource,
  ...(message.context === undefined ? {} : { context: message.context }),
  ...(message.senderThreadId === undefined ? {} : { senderThreadId: message.senderThreadId }),
  ...(message.linkedSender === undefined ? {} : { linkedSender: message.linkedSender }),
  ...(message.scheduledTaskId === undefined ? {} : { scheduledTaskId: message.scheduledTaskId }),
  // One that named no model runs on whatever its chat uses, there as here.
  ...(message.followsThreadSelection === true ? {} : { modelSelection: run.modelSelection }),
  ...(run.modelOnce === undefined ? {} : { modelOnce: run.modelOnce }),
  ...(run.outputSchema === undefined ? {} : { outputSchema: run.outputSchema }),
  ...(run.freshContext === undefined ? {} : { freshContext: run.freshContext }),
  ...(run.explicitQueue === undefined ? {} : { explicitQueue: run.explicitQueue }),
});

/** Moves everything over and returns, in words, what had to stay behind. */
export const moveAlong = Effect.fn("O8Brief.moveAlong")(function* (input: {
  readonly threads: Threads;
  readonly schedules: ScheduledTaskService.ScheduledTaskService["Service"];
  readonly from: OrchestrationV2ThreadShell;
  readonly to: ThreadId;
  readonly key: string;
}) {
  const { threads, schedules, from, to, key } = input;
  const stayed: Array<string> = [];
  const step = <A, E>(what: string, effect: Effect.Effect<A, E>) =>
    effect.pipe(
      Effect.catchCause((cause) => {
        stayed.push(what);
        return Effect.logWarning("oper8 could not move something to the fresh chat", {
          what,
          cause,
        });
      }),
    );
  const command = (name: string) => CommandId.make(`command:${key}:${name}`);

  yield* step("the schedules and held jobs", schedules.handOverThreadTasks({ from: from.id, to }));

  for (const link of from.pullRequests ?? []) {
    const { host, repository, number } = link;
    // A finished one is history, and could close the fresh chat with it.
    if (link.snapshot !== null && link.snapshot.state !== "open") continue;
    const name = `${host}/${repository}#${number}`;
    const pullRequest = { host, repository, number };
    yield* step(
      `pull request ${repository}#${number}`,
      Effect.gen(function* () {
        yield* threads.dispatch({
          type: "thread.pull-request.link",
          commandId: command(`link:${name}`),
          threadId: to,
          ...pullRequest,
          url: link.url,
          source: link.source,
          ...(link.repositoryWebUrl === undefined
            ? {}
            : { repositoryWebUrl: link.repositoryWebUrl }),
        });
        if (link.watch === undefined) return;
        yield* threads.dispatch({
          type: "thread.pull-request.watch",
          commandId: command(`watch:${name}`),
          threadId: to,
          ...pullRequest,
          watching: true,
          until: link.watch.until ?? "checks",
        });
        yield* threads.dispatch({
          type: "thread.pull-request.watch",
          commandId: command(`unwatch:${name}`),
          threadId: from.id,
          ...pullRequest,
          watching: false,
        });
      }),
    );
  }

  for (const { linkedAt: _linkedAt, ...issue } of from.issues ?? []) {
    yield* step(
      `issue ${issue.displayKey}`,
      threads.dispatch({
        type: "thread.issue.link",
        commandId: command(`issue:${issue.tracker}:${issue.host}:${issue.scope}:${issue.key}`),
        threadId: to,
        ...issue,
      }),
    );
  }

  if (from.pinnedAt != null) {
    yield* step(
      "the pin",
      Effect.andThen(
        threads.dispatch({
          type: "thread.pin",
          commandId: command("pin"),
          threadId: to,
          ...(from.pinOrderKey == null ? {} : { orderKey: from.pinOrderKey }),
        }),
        threads.dispatch({
          type: "thread.unpin",
          commandId: command("unpin"),
          threadId: from.id,
        }),
      ),
    );
  }

  yield* step(
    "the waiting messages",
    Effect.gen(function* () {
      const waiting = yield* waitingIn(threads, from.id);
      const messages = new Map(waiting.messages.map((message) => [message.id, message]));
      for (const run of queuedRunsInDeliveryOrder(waiting)) {
        const message = messages.get(run.userMessageId);
        // A guest was let into this chat, not into the next one.
        if (message === undefined || message.context?.guest !== undefined) continue;
        if (isAutomaticCompletionRun(waiting, run)) continue;
        const messageId = MessageId.make(`${message.id}:${key}`);
        // Sent there before it is taken out here: twice can be seen and deleted, gone can't.
        yield* threads.dispatch({
          type: "message.dispatch",
          commandId: command(`message:${message.id}`),
          threadId: to,
          messageId,
          ...sameMessage(run, message),
          dispatchMode: { type: "queue_after_active" },
        });
        if (run.queuePaused === true) {
          const moved = yield* waitingIn(threads, to);
          const paused = moved.runs.find(({ userMessageId }) => userMessageId === messageId);
          if (paused !== undefined) {
            yield* threads.dispatch({
              type: "queued-run.pause",
              commandId: command(`pause:${message.id}`),
              threadId: to,
              runId: paused.id,
              paused: true,
            });
          }
        }
        yield* threads.dispatch({
          type: "queued-run.cancel",
          commandId: command(`cancel:${message.id}`),
          threadId: from.id,
          runId: run.id,
        });
      }
    }),
  );
  return stayed;
});
