/** Takes back a message its owner just sent: the agent stops and the message leaves the chat. */
import { CommandId, type RunId, type ThreadId } from "@oper8/contracts/baseSchemas";
import {
  O8UndoSendError,
  type O8UndoSendInput,
  type O8UndoSendResult,
} from "@oper8/contracts/o8UndoSend";
import type {
  OrchestrationV2Checkpoint,
  OrchestrationV2DomainEvent,
  OrchestrationV2Run,
} from "@oper8/contracts/orchestrationV2";
import { randomUuidV4 } from "@oper8/provider-core/server/randomUuid";
import * as Context from "effect/Context";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

import { isActiveRun } from "../orchestration-v2/CommandPolicy.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import type * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";

/** Long enough for an agent that is slow to stop; after it the message simply stays. */
const STOP_TIMEOUT = "20 seconds";
const REWIND_TIMEOUT = "60 seconds";

interface UndoTarget {
  readonly run: OrchestrationV2Run;
  readonly checkpoint: OrchestrationV2Checkpoint | undefined;
}

/** The events that can end a wait here. Progress of the reply itself never does. */
const SETTLING_EVENTS: ReadonlySet<OrchestrationV2DomainEvent["type"]> = new Set([
  "run.updated",
  "checkpoint.captured",
  "thread.metadata-updated",
]);

export class UndoSendService extends Context.Service<
  UndoSendService,
  {
    readonly undo: (input: O8UndoSendInput) => Effect.Effect<O8UndoSendResult, O8UndoSendError>;
  }
>()("oper8/o8UndoSend/UndoSendService") {}

/** Runs that show nothing in the chat, so "before the message" looks past them. */
const leftNothing = ({ status, startedAt }: OrchestrationV2Run) =>
  status === "rolled_back" || status === "queued" || (status === "cancelled" && startedAt === null);

/** The point "Edit from here" goes back to for a turn; the clients' `findRevertCheckpoint`. */
const checkpointOfTurn = (
  records: ProjectionStore.ProjectionRecords<"checkpoints" | "checkpointScopes">,
  ordinal: number,
) => {
  const repositories = new Set(
    records.checkpointScopes.flatMap(({ id, repositoryPath }) =>
      typeof repositoryPath === "string" ? [id] : [],
    ),
  );
  return records.checkpoints.findLast(
    (checkpoint) =>
      !repositories.has(checkpoint.scopeId) &&
      checkpoint.status !== "stale" &&
      (checkpoint.appRunOrdinal === ordinal ||
        (checkpoint.appRunOrdinal === null &&
          checkpoint.ordinalWithinScope === ordinal &&
          (ordinal === 0 || checkpoint.conversationOnly === true))),
  );
};

const make = Effect.gen(function* () {
  const engine = yield* Orchestrator.OrchestratorV2;
  const scope = yield* Effect.scope;
  const newCommandId = Effect.map(randomUuidV4, (id) =>
    CommandId.make(`command:o8-undo-send:${id}`),
  );

  /** Reads now and again after each event that could change the answer, until there is one. */
  const waitFor = Effect.fnUntraced(function* <A, E, R>(
    threadId: ThreadId,
    limit: Duration.Input,
    read: Effect.Effect<A | undefined, E, R>,
  ) {
    const afterSequence = yield* engine.getThreadEventSequence(threadId);
    const answer = yield* Stream.make(null).pipe(
      Stream.concat(
        engine
          .streamStoredEventsFrom({ threadId, afterSequence })
          .pipe(Stream.filter(({ event }) => SETTLING_EVENTS.has(event.type))),
      ),
      Stream.mapEffect(() => read),
      Stream.filter((value) => value !== undefined),
      Stream.runHead,
      Effect.timeoutOption(limit),
    );
    return Option.getOrUndefined(Option.flatten(answer));
  });

  const rewind = Effect.fnUntraced(function* (
    threadId: ThreadId,
    runId: RunId,
    { run, checkpoint }: UndoTarget,
  ) {
    if (leftNothing(run)) return true;
    if (checkpoint === undefined) return false;
    const commandId = yield* newCommandId;
    yield* engine.dispatch({
      type: "checkpoint.rollback",
      commandId,
      threadId,
      scopeId: checkpoint.scopeId,
      checkpointId: checkpoint.id,
      restoreFiles: false,
    });
    const outcome = yield* waitFor(
      threadId,
      REWIND_TIMEOUT,
      Effect.map(
        engine.getThreadRecords(threadId, ["runs"], { runIds: [runId] }),
        ({ thread, runs }) =>
          runs[0]?.status === "rolled_back"
            ? "removed"
            : thread.rollbackFailure?.requestId === commandId
              ? "failed"
              : undefined,
      ),
    );
    return outcome === "removed";
  });

  const undo = Effect.fn("O8UndoSend.undo")(function* ({ threadId, messageId }: O8UndoSendInput) {
    const { runs } = yield* engine.getThreadRecords(threadId, ["runs"], {
      runForMessageId: messageId,
      includeLatestExecutedRun: true,
    });
    const sent = runs.find((run) => run.userMessageId === messageId);
    if (sent === undefined) {
      return yield* new O8UndoSendError({
        message: "The agent is already working with that message, so it can't be taken back.",
      });
    }
    const runId = sent.id;
    if (sent.status === "queued") {
      yield* engine.dispatch({
        type: "queued-run.cancel",
        commandId: yield* newCommandId,
        threadId,
        runId,
      });
      return { removed: true };
    }

    const { runs: waiting } = yield* engine.getThreadRecords(threadId, ["runs"], {
      runStatuses: ["queued"],
    });
    // The line would start on the next message before this one is out of the chat.
    const resumesLine = waiting.some((run) => run.queueHeld !== true);
    if (isActiveRun(sent)) {
      yield* engine.dispatch({
        type: "run.interrupt",
        commandId: yield* newCommandId,
        threadId,
        runId,
        reason: "You took the message back",
        holdQueue: true,
      });
    }

    const readTarget = Effect.gen(function* () {
      const records = yield* engine.getThreadRecords(threadId, [
        "runs",
        "checkpoints",
        "checkpointScopes",
      ]);
      const run = records.runs.find((one) => one.id === runId);
      if (run === undefined || isActiveRun(run)) return undefined;
      const before = records.runs
        .filter((one) => one.ordinal < run.ordinal && !leftNothing(one))
        .reduce((latest, one) => Math.max(latest, one.ordinal), 0);
      const checkpoint = checkpointOfTurn(records, before);
      // A new chat has no point to go back to until the stopped run's own snapshot is written.
      if (checkpoint === undefined && (yield* engine.hasUnsettledCheckpointCapture(threadId))) {
        return undefined;
      }
      return { run, checkpoint };
    });
    const target = yield* waitFor(threadId, STOP_TIMEOUT, readTarget);
    if (target === undefined) {
      return yield* new O8UndoSendError({ message: "The agent did not stop in time." });
    }

    const removed = yield* rewind(threadId, runId, target).pipe(
      Effect.catch((cause) =>
        Effect.logWarning("oper8 stopped a message it could not take out of the chat", {
          threadId,
          runId,
          cause,
        }).pipe(Effect.as(false)),
      ),
    );
    if (resumesLine) {
      yield* engine.dispatch({ type: "queue.resume", commandId: yield* newCommandId, threadId });
    }
    return { removed };
  });

  return UndoSendService.of({
    undo: Effect.fn("O8UndoSend.undoSend")(
      function* (input) {
        // Finishes even when the asking window closes, or the line would stay on hold.
        return yield* Fiber.join(yield* Effect.forkIn(undo(input), scope));
      },
      (effect, input) =>
        effect.pipe(
          Effect.tapError((cause) =>
            Effect.logWarning("oper8 undo send failed", { ...input, cause }),
          ),
          Effect.mapError((cause) =>
            cause._tag === "O8UndoSendError"
              ? cause
              : new O8UndoSendError({ message: "That message could not be taken back." }),
          ),
        ),
    ),
  });
});

export const layer = Layer.effect(UndoSendService, make);
