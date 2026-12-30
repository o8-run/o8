/**
 * What agents know about the plan. Before each turn an agent hears what is left and when it
 * resets, heavy work it holds starts by itself when there is room, and every job shows how much of
 * the week it used.
 */
import { type RunId, ScheduledTaskId, type ThreadId } from "@oper8/contracts/baseSchemas";
import {
  DEFAULT_O8_LIMITS_SETTINGS,
  type O8JobCosts,
  type O8JobCostsInput,
  O8LimitsError,
  O8LimitsSettings,
  type O8WeekShares,
} from "@oper8/contracts/o8Limits";
import type { ProviderInteractionMode, RuntimeMode } from "@oper8/contracts/providerPolicy";
import type { ServerProvider } from "@oper8/contracts/server";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import {
  Orchestrator,
  ProviderRegistry,
  registerO8TurnContextResolver,
  ServerConfig,
  ThreadManagementService as ThreadManagement,
} from "../o8/extensionApi.ts";
import { makeJsonStore } from "../o8/jsonStore.ts";
import { describe } from "../o8ReviewLoop/reviewLoopRules.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import { forkParked } from "../serverActivation.ts";
import * as UsageService from "../usage/UsageService.ts";
import { type CostTurn, countedTotal, jobCostsOf, type JobRun, weekSharesOf } from "./jobCosts.ts";
import {
  countsAs,
  heldUntil,
  limitLevel,
  limitsText,
  type LiveWindow,
  readPlanLimits,
} from "./limitRules.ts";

const LIMITS_FILE = "o8-limits.json";
const HELD_CHECK_EVERY = "5 minutes";
/** A percent is reported whole, so what one stands for is only steady once several are used. */
const STEADY_FROM_PERCENT = 10;
const ONE_PERCENT_KEPT_MS = 10 * 60_000;
/** Two jobs held by different chats would otherwise start in the same minute. */
const HELD_APART_MS = 5 * 60_000;
/** Far more than a chat shows before someone scrolls up, and small enough to send again. */
const JOBS_SHOWN = 100;

const LimitsState = Schema.Struct({
  settings: O8LimitsSettings,
  /** Scheduled tasks that may start sooner than their time, oldest first. */
  held: Schema.Array(Schema.Struct({ taskId: ScheduledTaskId, instanceId: Schema.String })),
  /** What one percent of a week last stood for on each account, in counted dollars. */
  onePercent: Schema.Record(Schema.String, Schema.Finite),
});
type LimitsState = typeof LimitsState.Type;

export interface HoldInput {
  readonly threadId: ThreadId;
  readonly title: string;
  readonly prompt: string;
  readonly runtimeMode: RuntimeMode;
  readonly interactionMode: ProviderInteractionMode;
}

export interface HoldResult {
  readonly held: boolean;
  readonly startsAt?: string;
  readonly scheduledTaskId?: string;
  /** Why nothing was held. */
  readonly why?: string;
}

export class LimitsService extends Context.Service<
  LimitsService,
  {
    readonly subscribe: Stream.Stream<O8LimitsSettings>;
    readonly update: (input: O8LimitsSettings) => Effect.Effect<O8LimitsSettings, O8LimitsError>;
    readonly jobCosts: (input: O8JobCostsInput) => Stream.Stream<O8JobCosts, O8LimitsError>;
    readonly weekShares: Effect.Effect<O8WeekShares, O8LimitsError>;
    /** Schedules a job for when the plan has room, unless it has room now. */
    readonly hold: (input: HoldInput) => Effect.Effect<HoldResult, O8LimitsError>;
    /** Starts the oldest held job when there is room to spare; for the timer and tests. */
    readonly startHeld: Effect.Effect<void>;
  }
>()("oper8/o8Limits/LimitsService") {}

const refuse = (message: string) => new O8LimitsError({ message });
const isRefusal = Schema.is(O8LimitsError);
const asRefusal = (cause: unknown) => (isRefusal(cause) ? cause : refuse(describe(cause)));

const readableTime = (at: number): string =>
  DateTime.formatLocal(DateTime.makeUnsafe(at), {
    locale: "en-US",
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

const TURN_COLUMNS = `
  turns.thread_id AS "threadId",
  attempts.run_id AS "runId",
  provider_threads.provider_instance_id AS "instanceId",
  turns.started_at AS "startedAt",
  turns.completed_at AS "completedAt",
  json_extract(turns.payload_json, '$.turnTokenUsage') AS "usageJson",
  json_extract(turns.payload_json, '$.model') AS "model"
`;
const TURN_TABLES = `
  orchestration_v2_projection_provider_turns AS turns
  LEFT JOIN orchestration_v2_projection_run_attempts AS attempts
    ON attempts.attempt_id = turns.run_attempt_id
  LEFT JOIN orchestration_v2_projection_provider_threads AS provider_threads
    ON provider_threads.provider_thread_id = turns.provider_thread_id
`;

const make = Effect.gen(function* () {
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const store = yield* makeJsonStore<LimitsState, unknown>({
    stateDir,
    fileName: LIMITS_FILE,
    schema: LimitsState,
    empty: { settings: DEFAULT_O8_LIMITS_SETTINGS, held: [], onePercent: {} },
  });
  const sql = yield* SqlClient.SqlClient;
  const usage = yield* UsageService.UsageService;
  const engine = yield* Orchestrator.OrchestratorV2;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const providers = yield* ProviderRegistry.ProviderRegistry;
  const scheduledTasks = yield* ScheduledTaskService.ScheduledTaskService;

  const providerOf = Effect.fn("O8Limits.providerOf")(function* (instanceId: string) {
    const all = yield* providers.getProviders;
    return all.find((provider) => provider.instanceId === instanceId);
  });
  const limitsOf = (provider: ServerProvider | undefined, now: number) =>
    readPlanLimits(provider?.usageLimits?.windows ?? [], now);

  /** A helper's account is left out: the chat that started it decides what waits. */
  const instanceOfRun = Effect.fn("O8Limits.instanceOfRun")(function* (runId: RunId) {
    const rows = yield* sql<{ readonly instanceId: string | null }>`
      SELECT runs.provider_instance_id AS "instanceId"
      FROM orchestration_v2_projection_runs AS runs
      JOIN orchestration_v2_projection_threads AS threads ON threads.thread_id = runs.thread_id
      WHERE runs.run_id = ${runId}
        AND COALESCE(json_extract(threads.payload_json, '$.lineage.relationshipToParent'), '') <> 'subagent'
    `;
    return rows[0]?.instanceId ?? null;
  });

  const unregister = registerO8TurnContextResolver("o8.limits", ({ runId }) =>
    Effect.gen(function* () {
      if (!(yield* store.get).settings.enabled) return undefined;
      const instanceId = yield* instanceOfRun(runId);
      const provider = instanceId === null ? undefined : yield* providerOf(instanceId);
      if (provider === undefined) return undefined;
      const now = yield* Clock.currentTimeMillis;
      const text = limitsText({
        provider: provider.displayName ?? provider.driver,
        driver: provider.driver,
        limits: limitsOf(provider, now),
        now,
        time: readableTime,
      });
      return text ?? undefined;
    }).pipe(Effect.orElseSucceed(() => undefined)),
  );
  yield* Effect.addFinalizer(() => Effect.sync(unregister));

  const turnsSince = (instanceId: string, since: string) => sql<CostTurn>`
    SELECT ${sql.literal(TURN_COLUMNS)} FROM ${sql.literal(TURN_TABLES)}
    WHERE provider_threads.provider_instance_id = ${instanceId}
      AND turns.completed_at >= ${since}
      AND turns.started_at IS NOT NULL
  `;

  const measured = new Map<string, { readonly at: number; readonly value: number | null }>();

  /**
   * What one percent of a week stands for: everything counted since the week began, divided by
   * the percent the provider reports. Use outside this app makes a percent look cheaper than it is.
   */
  const measureOnePercent = Effect.fn("O8Limits.measureOnePercent")(function* (
    instanceId: string,
    week: LiveWindow | null,
    driver: string,
  ) {
    const known = (yield* store.get).onePercent[instanceId] ?? null;
    if (week === null || week.used < 1) return known;
    if (known !== null && week.used < STEADY_FROM_PERCENT) return known;
    const price = yield* usage.turnPricer;
    const turns = yield* turnsSince(
      instanceId,
      DateTime.formatIso(DateTime.makeUnsafe(week.startedAt)),
    );
    const total = countedTotal(turns, price, (_, at) => countsAs(driver, at));
    if (total <= 0) return known;
    const value = total / week.used;
    if (week.used >= STEADY_FROM_PERCENT) {
      yield* store
        .modify((state) => {
          const before = state.onePercent[instanceId];
          return Effect.succeed(
            before !== undefined && Math.abs(value - before) < before * 0.05
              ? state
              : { ...state, onePercent: { ...state.onePercent, [instanceId]: value } },
          );
        })
        .pipe(Effect.ignore);
    }
    return value;
  });

  /** What one percent stands for on every account that has a weekly limit. */
  const onePercents = Effect.fn("O8Limits.onePercents")(function* () {
    const now = yield* Clock.currentTimeMillis;
    const all = yield* providers.getProviders;
    for (const provider of all) {
      const before = measured.get(provider.instanceId);
      if (before !== undefined && now - before.at < ONE_PERCENT_KEPT_MS) continue;
      const { week } = limitsOf(provider, now);
      measured.set(provider.instanceId, {
        at: now,
        value: yield* measureOnePercent(provider.instanceId, week, provider.driver),
      });
    }
    const drivers = new Map<string, string>(
      all.map(({ instanceId, driver }) => [instanceId, driver]),
    );
    return {
      now,
      all,
      onePercent: (instanceId: string) => measured.get(instanceId)?.value ?? null,
      countsAs: (instanceId: string, at: number) => countsAs(drivers.get(instanceId) ?? "", at),
    };
  });

  const readJobCosts = Effect.fn("O8Limits.readJobCosts")(function* (threadId: ThreadId) {
    const latest = yield* sql<JobRun>`
      SELECT run_id AS "runId", provider_instance_id AS "instanceId",
        COALESCE(json_extract(payload_json, '$.startedAt'), requested_at) AS "startedAt"
      FROM orchestration_v2_projection_runs
      WHERE thread_id = ${threadId} AND status <> 'queued'
      ORDER BY ordinal DESC LIMIT ${JOBS_SHOWN}
    `;
    if (latest.length === 0) return { jobs: [] };
    const runs = latest.toReversed();
    const turns = yield* sql<CostTurn>`
      WITH RECURSIVE helpers(id, parent) AS MATERIALIZED (
        SELECT thread_id, json_extract(payload_json, '$.lineage.parentThreadId')
        FROM orchestration_v2_projection_threads
        WHERE json_extract(payload_json, '$.lineage.relationshipToParent') = 'subagent'
      ),
      family(id) AS (
        SELECT ${threadId}
        UNION
        SELECT helpers.id FROM helpers JOIN family ON helpers.parent = family.id
      )
      SELECT ${sql.literal(TURN_COLUMNS)} FROM ${sql.literal(TURN_TABLES)}
      WHERE turns.thread_id IN (SELECT id FROM family)
        AND turns.started_at >= ${runs[0]!.startedAt} AND turns.completed_at IS NOT NULL
    `;
    const price = yield* usage.turnPricer;
    const { onePercent, countsAs } = yield* onePercents();
    return { jobs: jobCostsOf({ threadId, runs, turns, price, countsAs, onePercent }) };
  }, Effect.mapError(asRefusal));

  const jobCosts: LimitsService["Service"]["jobCosts"] = ({ threadId }) =>
    Stream.concat(
      Stream.succeed(undefined),
      engine.streamDomainEvents.pipe(
        Stream.filter(
          (event) =>
            event.type === "run.updated" &&
            event.threadId === threadId &&
            event.payload.completedAt !== null,
        ),
        Stream.debounce("2 seconds"),
        Stream.mapError(asRefusal),
      ),
    ).pipe(Stream.mapEffect(() => readJobCosts(threadId)));

  const weekShares = Effect.gen(function* () {
    const { all, now, onePercent, countsAs } = yield* onePercents();
    const price = yield* usage.turnPricer;
    const turns = yield* Effect.forEach(all, (provider) => {
      const { week } = limitsOf(provider, now);
      return week === null
        ? Effect.succeed([])
        : turnsSince(provider.instanceId, DateTime.formatIso(DateTime.makeUnsafe(week.startedAt)));
    });
    return { threads: weekSharesOf(turns.flat(), price, countsAs, onePercent) };
  }).pipe(Effect.mapError(asRefusal), Effect.withSpan("O8Limits.weekShares"));

  const hold: LimitsService["Service"]["hold"] = Effect.fn("O8Limits.hold")(function* (input) {
    const thread = yield* threads.getThreadShell(input.threadId);
    if (thread === null) return yield* refuse("This chat is no longer here.");
    const instanceId = thread.modelSelection.instanceId;
    const provider = yield* providerOf(instanceId);
    const now = yield* Clock.currentTimeMillis;
    const until =
      provider === undefined ? null : heldUntil(limitsOf(provider, now), provider.driver, now);
    if (until === null) {
      return { held: false, why: "There is room for it now, so nothing was held. Do it now." };
    }
    const { held } = yield* store.get;
    const startsAt = DateTime.formatIso(DateTime.makeUnsafe(until + held.length * HELD_APART_MS));
    const { task } = yield* scheduledTasks.upsert({
      title: input.title,
      prompt: `${input.prompt}\n\n(You held this job on ${readableTime(now)} until the plan had room for it. Do it now.)`,
      enabled: true,
      schedule: { type: "once", runAt: startsAt },
      projectId: thread.projectId,
      threadId: input.threadId,
      threadMode: "continue",
      sendMode: "queue",
      workspaceStrategy: { type: "root" },
      modelSelection: thread.modelSelection,
      runtimeMode: input.runtimeMode,
      interactionMode: input.interactionMode,
      createdBy: "agent",
      creationSource: "mcp",
      createdFrom: { threadId: input.threadId },
    });
    yield* store.modify((state) =>
      Effect.succeed({ ...state, held: [...state.held, { taskId: task.id, instanceId }] }),
    );
    return { held: true, startsAt: readableTime(Date.parse(startsAt)), scheduledTaskId: task.id };
  }, Effect.mapError(asRefusal));

  const startHeld = Effect.gen(function* () {
    const { held } = yield* store.get;
    if (held.length === 0) return;
    const now = yield* Clock.currentTimeMillis;
    const { tasks } = yield* scheduledTasks.list();
    // The owner may have removed or stopped one, and one whose time came has started by itself.
    const waiting = held.filter(({ taskId }) =>
      tasks.some((task) => task.id === taskId && task.enabled && task.nextRunAt !== null),
    );
    if (waiting.length !== held.length) {
      yield* store.modify((state) => Effect.succeed({ ...state, held: waiting }));
    }
    for (const { taskId, instanceId } of waiting) {
      const provider = yield* providerOf(instanceId);
      if (limitLevel(limitsOf(provider, now), now).type !== "spare") continue;
      yield* store.modify((state) =>
        Effect.succeed({ ...state, held: state.held.filter((job) => job.taskId !== taskId) }),
      );
      yield* scheduledTasks.runNow({ id: taskId });
      yield* scheduledTasks.setEnabled({ id: taskId, enabled: false });
      // One at a time: the next look sees what this one used.
      return;
    }
  }).pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning("oper8 held jobs could not be checked", { cause }),
    ),
    Effect.withSpan("O8Limits.startHeld"),
  );
  yield* forkParked(startHeld.pipe(Effect.repeat(Schedule.spaced(HELD_CHECK_EVERY))));

  return LimitsService.of({
    subscribe: store.changes.pipe(
      Stream.map(({ settings }) => settings),
      Stream.changes,
    ),
    update: Effect.fn("O8Limits.update")(function* ({ enabled }) {
      yield* store
        .modify((state) => Effect.succeed({ ...state, settings: { enabled } }))
        .pipe(Effect.mapError(() => refuse("Could not save the setting.")));
      return { enabled };
    }),
    jobCosts,
    weekShares,
    hold,
    startHeld,
  });
});

export const layer = Layer.effect(LimitsService, make);
