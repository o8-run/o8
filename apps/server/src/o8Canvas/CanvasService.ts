import type { ThreadId } from "@oper8/contracts/baseSchemas";
import type { O8CanvasAction, O8CanvasRequest, O8CanvasResult } from "@oper8/contracts/o8Canvas";
import { randomUuidV4 } from "@oper8/provider-core/server/randomUuid";
import type * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

type Requests = Queue.Queue<O8CanvasRequest, Cause.Done>;

const refused = (error: string): O8CanvasResult => ({
  error,
  layout: "tiled",
  saved: [],
  panes: [],
});

/**
 * Hands what an agent asks of the canvas to the window the person used last. The layout lives in
 * that window, so this keeps no copy of it.
 */
export const make = Effect.gen(function* () {
  const windows = new Map<string, { readonly requests: Requests; usedAt: number }>();
  let uses = 0;
  let arrival = yield* Deferred.make<void>();
  let asked: {
    readonly requestId: string;
    readonly requests: Requests;
    readonly answer: Deferred.Deferred<O8CanvasResult>;
  } | null = null;
  // Clients keep only the newest request they were sent, so the next one waits for an answer.
  const oneAtATime = yield* Semaphore.make(1);

  const subscribe = ({ hostId }: { readonly hostId: string }) =>
    Stream.callback<O8CanvasRequest>((requests) =>
      Effect.acquireRelease(
        Effect.gen(function* () {
          windows.set(hostId, { requests, usedAt: ++uses });
          const arrived = arrival;
          arrival = yield* Deferred.make<void>();
          yield* Deferred.succeed(arrived, undefined);
        }),
        () =>
          Effect.suspend(() => {
            if (windows.get(hostId)?.requests === requests) windows.delete(hostId);
            return asked?.requests === requests
              ? Deferred.succeed(asked.answer, refused("The oper8 window left the canvas."))
              : Effect.void;
          }),
      ),
    );

  const focus = ({ hostId }: { readonly hostId: string }) =>
    Effect.sync(() => {
      const window = windows.get(hostId);
      if (window) window.usedAt = ++uses;
    });

  const respond = (input: { readonly requestId: string; readonly result: O8CanvasResult }) =>
    Effect.suspend(() =>
      asked?.requestId === input.requestId
        ? Effect.asVoid(Deferred.succeed(asked.answer, input.result))
        : Effect.void,
    );

  const run = Effect.fn("CanvasService.run")(function* (
    threadId: ThreadId | null,
    action: O8CanvasAction,
  ) {
    const requestId = yield* randomUuidV4;
    const answer = yield* Deferred.make<O8CanvasResult>();
    // The canvas may be opening: on its way to another chat, or from a page without one.
    if (windows.size === 0) yield* Deferred.await(arrival).pipe(Effect.timeoutOption("3 seconds"));
    const window = [...windows.values()].toSorted((a, b) => b.usedAt - a.usedAt)[0];
    if (!window) {
      return refused(
        "No oper8 window has a thread open wide enough for the canvas. Ask the person to open one.",
      );
    }
    asked = { requestId, requests: window.requests, answer };
    yield* Queue.offer(window.requests, { requestId, threadId, action });
    const result = yield* Deferred.await(answer).pipe(Effect.timeoutOption("60 seconds"));
    return Option.getOrElse(result, () =>
      refused("The oper8 window did not answer in time. List the canvas before trying again."),
    );
  }, oneAtATime.withPermits(1));

  return { subscribe, focus, respond, run };
});

export class CanvasService extends Context.Service<CanvasService, Effect.Success<typeof make>>()(
  "oper8/o8Canvas/CanvasService",
) {}

export const layer = Layer.effect(CanvasService, make);
