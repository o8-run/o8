import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  EventId,
  MessageId,
  NodeId,
  ProviderSessionId,
  ProviderTurnId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
} from "@oper8/contracts/baseSchemas";
import type { OrchestrationV2DomainEvent } from "@oper8/contracts/orchestrationV2";
import { expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as PersistenceFixtures from "../../testkit/PersistenceFixtures.ts";
import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";
import * as ServerConfig from "../config.ts";
import { CodexProviderCapabilities } from "../orchestration-v2/Adapters/CodexAdapterSupport.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as SetAsideService from "./SetAsideService.ts";

const threadId = ThreadId.make("thread:line");
const runId = RunId.make("run:asking");
const rootNodeId = NodeId.make("node:root");
const sessionId = ProviderSessionId.make("session:line");
const turnId = ProviderTurnId.make("turn:asking");

const layerDatabase = SqlitePersistence.layerMemory;
/** Reads the events from the first one, so none is missed while the service starts. */
const layerFromFirstEvent = Layer.effect(
  Orchestrator.OrchestratorV2,
  Effect.map(Orchestrator.OrchestratorV2, (engine) =>
    Orchestrator.OrchestratorV2.of({
      ...engine,
      streamReactorEvents: (reactor) => engine.streamReactorEvents(reactor, 0),
    }),
  ),
);
const layerTest = SetAsideService.layer.pipe(
  Layer.provide(layerFromFirstEvent),
  Layer.provideMerge(
    Layer.mergeAll(
      ProjectionStore.layer.pipe(
        Layer.provide(NodeCrypto.layerDigest),
        Layer.provide(layerDatabase),
      ),
      ProviderReplayHarness.layerWithRegistry(
        { name: "o8-set-aside" },
        ProviderAdapterRegistry.layerFromAdapters([]),
        { databaseLayer: layerDatabase, runEffectWorker: false },
      ),
      ServerConfig.layerTest(process.cwd(), { prefix: "o8-set-aside-test-" }),
    ),
  ),
  Layer.provideMerge(NodeServices.layer),
);

const write = Effect.fnUntraced(function* (events: ReadonlyArray<OrchestrationV2DomainEvent>) {
  yield* (yield* EventSink.EventSinkV2).write({ events });
});

/** A running turn with one more message waiting behind it. */
const busyChat = Effect.gen(function* () {
  const now = yield* DateTime.now;
  const waiting = RunId.make("run:waiting");
  yield* write([
    PersistenceFixtures.threadCreatedEvent("thread", PersistenceFixtures.makeThread(threadId, now)),
    {
      id: EventId.make("session"),
      type: "provider-session.attached",
      threadId,
      occurredAt: now,
      payload: PersistenceFixtures.makeProviderSession(sessionId, now, {
        capabilities: {
          ...CodexProviderCapabilities,
          turns: { ...CodexProviderCapabilities.turns, supportsRequestSetAside: true },
        },
      }),
    },
    PersistenceFixtures.runEvent(
      "run",
      "run.created",
      PersistenceFixtures.makeRun(threadId, runId, now, { status: "running", rootNodeId }),
    ),
    PersistenceFixtures.messageUpdatedEvent(
      "message",
      PersistenceFixtures.makeMessage(threadId, MessageId.make(`message:${waiting}`), now, {
        role: "user",
        text: "write the docs",
      }),
    ),
    PersistenceFixtures.runEvent(
      "queued",
      "run.created",
      PersistenceFixtures.makeRun(threadId, waiting, now, { status: "queued", ordinal: 2 }),
    ),
  ]);
});

const ask = Effect.fnUntraced(function* (id: string, question: string) {
  const now = yield* DateTime.now;
  const requestId = RuntimeRequestId.make(id);
  const nodeId = NodeId.make(`node:${id}`);
  const shared = { runId, providerTurnId: turnId, status: "waiting" as const, completedAt: null };
  yield* write([
    PersistenceFixtures.nodeUpdatedEvent(
      `${id}:node`,
      PersistenceFixtures.makeNode(threadId, nodeId, now, {
        ...shared,
        rootNodeId,
        kind: "user_input_request",
        runtimeRequestId: requestId,
      }),
    ),
    PersistenceFixtures.turnItemUpdatedEvent(
      `${id}:item`,
      PersistenceFixtures.makeTurnItem(threadId, TurnItemId.make(`item:${id}`), now, {
        ...shared,
        type: "user_input_request",
        nodeId,
        requestId,
        questions: [{ id, header: "Color", question, options: [] }],
      }),
    ),
    {
      id: EventId.make(`${id}:request`),
      type: "runtime-request.updated",
      threadId,
      runId,
      nodeId,
      occurredAt: now,
      payload: {
        id: requestId,
        nodeId,
        providerTurnId: turnId,
        nativeRequestRef: null,
        kind: "user_input",
        status: "pending",
        responseCapability: { type: "live", providerSessionId: sessionId },
        createdAt: now,
        resolvedAt: null,
      },
    },
  ]);
});

/** When the question was set aside, in seconds since the test began. */
const whenSetAside = Effect.fnUntraced(function* (id: string) {
  const engine = yield* Orchestrator.OrchestratorV2;
  return yield* engine.streamDomainEvents.pipe(
    Stream.flatMap((event) =>
      event.type === "runtime-request.updated" &&
      event.payload.id === id &&
      event.payload.setAsideAt !== undefined
        ? Stream.make(event.payload)
        : Stream.empty,
    ),
    Stream.take(1),
    Stream.runCollect,
    Effect.map(([request]) => ({
      status: request?.status,
      atSeconds: DateTime.toEpochMillis(request!.setAsideAt!) / 1000,
    })),
    Effect.forkScoped({ startImmediately: true }),
  );
});

it.effect("waits for an owner who is there, and not again for the same question", () =>
  Effect.gen(function* () {
    const setAside = yield* SetAsideService.SetAsideService;
    yield* busyChat;
    const first = yield* whenSetAside("first");
    yield* ask("first", "Which color?");
    yield* TestClock.adjust("90 seconds");
    yield* setAside.stillHere({ threadId });
    yield* TestClock.adjust("60 seconds");
    yield* TestClock.adjust("60 seconds");
    const { status, atSeconds } = yield* Fiber.join(first);
    expect(status).toBe("pending");
    expect(atSeconds).toBeGreaterThanOrEqual(210);

    const now = (yield* Clock.currentTimeMillis) / 1000;
    const again = yield* whenSetAside("again");
    yield* ask("again", "Which color?");
    // The first card still stands, so the repeat closes and nobody waits for it.
    expect(yield* Fiber.join(again)).toEqual({ status: "cancelled", atSeconds: now });
  }).pipe(Effect.provide(layerTest)),
);

it.effect("leaves questions open while the owner has this off", () =>
  Effect.gen(function* () {
    const setAside = yield* SetAsideService.SetAsideService;
    yield* setAside.setOn({ on: false });
    yield* busyChat;
    const first = yield* whenSetAside("first");
    yield* ask("first", "Which color?");
    yield* TestClock.adjust("10 minutes");
    yield* TestClock.adjust("10 minutes");
    yield* setAside.setOn({ on: true });
    expect((yield* Fiber.join(first)).atSeconds).toBe(1200);
  }).pipe(Effect.provide(layerTest)),
);
