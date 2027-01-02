/**
 * What customers say is broken. Their sites keep the reports and this asks for them, so nothing
 * here is open to the internet. One the owner sends on gets a chat, and is fixed by its merge.
 * Idea: @justinsunyt, https://x.com/justinsunyt/status/2101757933633556878
 */
import { CommandId, MessageId, type ProjectId, ThreadId } from "@oper8/contracts/baseSchemas";
import {
  O8CustomerReport,
  type O8CustomerReportMoveInput,
  O8CustomerReportsError,
  type O8CustomerReportsState,
  O8ReportSite,
  type O8ReportSiteHealth,
  type O8ReportSiteSetInput,
} from "@oper8/contracts/o8CustomerReports";
import { makeDrainableWorker } from "@oper8/shared/DrainableWorker";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as FiberMap from "effect/FiberMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import { runtimeModeRank } from "../mcp/delegatedTaskModes.ts";
import { makeJsonStore } from "../o8/jsonStore.ts";
import { asStartFailed, makeChatWork, startFailed } from "../o8JobLine/chatWork.ts";
import { judgeJob } from "../o8JobLine/jobLineRules.ts";
import { describe } from "../o8ReviewLoop/reviewLoopRules.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ThreadLaunch from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import { forkParked, withoutParentSpan } from "../serverActivation.ts";
import { cleanReport, fixIdsOf, fixPrompt, fixTitle, isReportFixChat } from "./reportRules.ts";
import * as ReportSite from "./ReportSite.ts";

const ASK_EVERY = Duration.minutes(5);
const ASK_AT_LEAST_EVERY = Duration.hours(1);
const CHECK_EVERY = "1 minute";
/** A try that ended may still go on: its chat works again, or its pull request is merged. */
const ENDED_TRY_CHECK_EVERY = "10 minutes";
/** Reports waiting for the owner. Past this the site keeps the rest until some are dealt with. */
const MAX_WAITING = 20;
/** Remembered so that a site cannot send them again. */
const ENDED_KEPT = 200;
const ENDED_SHOWN = 5;
const TOLD_PER_LOOK = 20;

const { health: _health, ...SavedSiteFields } = O8ReportSite.fields;
const SavedSite = Schema.Struct({ ...SavedSiteFields, cursor: Schema.NullOr(Schema.String) });
type SavedSite = typeof SavedSite.Type;

const SavedReport = Schema.Struct({
  ...O8CustomerReport.fields,
  /** Its chat was made. False between the owner's tap and then, which a restart goes on from. */
  launched: Schema.Boolean,
  /** What its site last heard. */
  told: Schema.NullOr(ReportSite.ToldStatus),
});
type SavedReport = typeof SavedReport.Type;

const Saved = Schema.Struct({
  sites: Schema.Array(SavedSite),
  reports: Schema.Array(SavedReport),
});
type Saved = typeof Saved.Type;

type ReportKey = Pick<O8CustomerReport, "projectId" | "id">;

export interface MarkInput extends ReportKey {
  readonly as: "new" | "fixed" | "closed";
}

export class CustomerReportsService extends Context.Service<
  CustomerReportsService,
  {
    readonly subscribe: Stream.Stream<O8CustomerReportsState>;
    readonly reportsOf: (projectId: ProjectId) => Effect.Effect<ReadonlyArray<O8CustomerReport>>;
    readonly setSite: (input: O8ReportSiteSetInput) => Effect.Effect<void, O8CustomerReportsError>;
    /** The owner's tap. Only this starts a chat. */
    readonly move: (
      input: O8CustomerReportMoveInput,
    ) => Effect.Effect<O8CustomerReport, O8CustomerReportsError>;
    /** An agent's word on a report. A chat that fixes one may speak only about that one. */
    readonly mark: (
      input: MarkInput,
      caller: ThreadId | null,
    ) => Effect.Effect<O8CustomerReport, O8CustomerReportsError>;
    /** Looks at every report and site now; for tests. */
    readonly check: Effect.Effect<void>;
  }
>()("oper8/o8CustomerReports/CustomerReportsService") {}

const refuse = (message: string) => new O8CustomerReportsError({ message });
const isRefusal = Schema.is(O8CustomerReportsError);
const asRefusal = (cause: unknown) => (isRefusal(cause) ? cause : refuse(describe(cause)));

const isSame = (left: ReportKey) => (right: ReportKey) =>
  left.id === right.id && left.projectId === right.projectId;
const isEnded = (report: O8CustomerReport) =>
  report.status === "fixed" || report.status === "closed";
const toTell = (report: SavedReport): ReportSite.ToldStatus =>
  report.status === "new" ? "seen" : report.status;

const publicReport = ({ launched: _launched, told: _told, ...report }: SavedReport) => report;

const originOf = (address: string) => new URL(address).origin;

const trimEnded = (reports: ReadonlyArray<SavedReport>, projectId: ProjectId) => {
  const ended = reports.filter((report) => report.projectId === projectId && isEnded(report));
  const dropped = new Set(ended.slice(0, Math.max(0, ended.length - ENDED_KEPT)));
  return dropped.size === 0 ? reports : reports.filter((report) => !dropped.has(report));
};

const make = Effect.gen(function* () {
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const store = yield* makeJsonStore({
    stateDir,
    fileName: "o8-customer-reports.json",
    schema: Saved,
    empty: { sites: [], reports: [] },
  });
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const reportSite = yield* ReportSite.ReportSite;
  const digest = yield* Digest.Digest;
  const engine = yield* Orchestrator.OrchestratorV2;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const launches = yield* ThreadLaunch.ThreadLaunchService;
  const { projectOf, defaultModel, freshBase, readPulls } = yield* makeChatWork;

  const health = yield* SubscriptionRef.make<ReadonlyMap<ProjectId, O8ReportSiteHealth>>(new Map());
  const watches = yield* FiberMap.make<ProjectId>();

  /** Named after the site too, so one site's secret can never be sent to another. */
  const secretName = ({ projectId, address }: Pick<SavedSite, "projectId" | "address">) =>
    digest
      .digest(Digest.sha256, new TextEncoder().encode(`${projectId}\n${originOf(address)}`))
      .pipe(
        Effect.map((hash) => `o8-customer-reports-${Hex.encode(hash)}`),
        Effect.orDie,
      );
  const forgetSecret = (site: SavedSite) => Effect.flatMap(secretName(site), secrets.remove);

  const nowIso = Effect.map(DateTime.now, DateTime.formatIso);
  const save = <E>(change: (saved: Saved) => Effect.Effect<Saved, E>) =>
    store.modify(change).pipe(Effect.mapError(asRefusal));
  const siteOf = (projectId: ProjectId) =>
    Effect.map(store.get, ({ sites }) => sites.find((site) => site.projectId === projectId));
  const reportOf = (key: ReportKey) =>
    Effect.map(store.get, ({ reports }) => reports.find(isSame(key)));

  /** Changes a report, unless it moved on from what the caller saw. */
  const settle = (seen: SavedReport, change: Partial<SavedReport>) =>
    save((saved) => {
      const now = saved.reports.find(isSame(seen));
      if (now?.status !== seen.status || now.attempt !== seen.attempt) return Effect.succeed(saved);
      const next = saved.reports.map((report) =>
        report === now ? { ...report, ...change } : report,
      );
      return Effect.succeed({ ...saved, reports: trimEnded(next, seen.projectId) });
    });

  const setHealth = (projectId: ProjectId, value: O8ReportSiteHealth | null) =>
    SubscriptionRef.update(health, (current) => {
      if (current.get(projectId) === (value ?? undefined)) return current;
      const next = new Map(current);
      if (value === null) next.delete(projectId);
      else next.set(projectId, value);
      return next;
    });

  const accessOf = Effect.fn("O8CustomerReports.accessOf")(function* (site: SavedSite) {
    const secret = yield* secrets.get(yield* secretName(site));
    return Option.map(secret, (bytes) => ({
      address: site.address,
      secret: Redacted.make(new TextDecoder().decode(bytes)),
    }));
  });

  /** Keeps what a site sent, with the place to go on from, in one write. */
  const receive = Effect.fn("O8CustomerReports.receive")(function* (
    site: SavedSite,
    page: { readonly reports: ReadonlyArray<unknown>; readonly next?: string | null },
  ) {
    const from = { origin: originOf(site.address), nowIso: yield* nowIso };
    const cleaned = page.reports.flatMap((raw) => {
      const report = cleanReport(raw, from);
      return report === null ? [] : [report];
    });
    if (cleaned.length < page.reports.length) {
      yield* Effect.logInfo("some customer reports could not be used", {
        projectId: site.projectId,
        dropped: page.reports.length - cleaned.length,
      });
    }
    yield* save((saved) => {
      const current = saved.sites.find((candidate) => candidate.projectId === site.projectId);
      if (current?.address !== site.address || !current.enabled) return Effect.succeed(saved);
      const known = new Set(
        saved.reports.flatMap((report) => (report.projectId === site.projectId ? report.id : [])),
      );
      const added: Array<SavedReport> = [];
      for (const report of cleaned) {
        if (known.has(report.id)) continue;
        known.add(report.id);
        added.push({
          ...report,
          projectId: site.projectId,
          status: "new",
          attempt: 0,
          threadId: null,
          pullRequest: null,
          stopped: null,
          startedAt: null,
          endedAt: null,
          launched: false,
          told: null,
        });
      }
      const cursor = page.next ?? current.cursor;
      if (added.length === 0 && cursor === current.cursor) return Effect.succeed(saved);
      return Effect.succeed({
        sites: saved.sites.map((other) => (other === current ? { ...current, cursor } : other)),
        reports: [...saved.reports, ...added],
      });
    });
  });

  /** Asks one site for what is new, then tells it where its reports stand. */
  const askSite = Effect.fn("O8CustomerReports.askSite")(function* (projectId: ProjectId) {
    const site = yield* siteOf(projectId);
    if (site === undefined || !site.enabled || !site.hasSecret) return "checking";
    const access = Option.getOrNull(yield* accessOf(site));
    if (access === null) return "wrong-secret";
    const waiting = (yield* store.get).reports.filter(
      (report) => report.projectId === projectId && report.status === "new",
    ).length;
    const limit = MAX_WAITING - waiting;
    const full = limit <= 0;
    if (!full) {
      yield* receive(site, yield* reportSite.list(access, { after: site.cursor, limit }));
    }

    const untold = (yield* store.get).reports.filter(
      (report) => report.projectId === projectId && report.told !== toTell(report),
    );
    for (const report of untold.slice(0, TOLD_PER_LOOK)) {
      const told = toTell(report);
      yield* reportSite.tell(access, report.id, told);
      yield* save((saved) =>
        Effect.succeed({
          ...saved,
          reports: saved.reports.map((other) =>
            isSame(report)(other) ? { ...other, told } : other,
          ),
        }),
      );
    }
    return full ? "full" : "ok";
  });

  /** One look at a site, which only ever says how it went. */
  const lookAtSite = (projectId: ProjectId) =>
    askSite(projectId).pipe(
      Effect.catchTags({
        ReportSiteFailed: ({ trouble }) => Effect.succeed(trouble),
        O8CustomerReportsError: (cause) =>
          Effect.logWarning("customer reports could not be saved", { projectId, cause }).pipe(
            Effect.as("checking" as const),
          ),
      }),
      Effect.catch((cause) =>
        Effect.logWarning("a site's secret could not be read", { projectId, cause }).pipe(
          Effect.as("wrong-secret" as const),
        ),
      ),
      Effect.tap((result) => setHealth(projectId, result)),
    );

  /** Asks now and then every few minutes, less and less often while the site is in trouble. */
  const watch = (projectId: ProjectId) =>
    FiberMap.run(
      watches,
      projectId,
      withoutParentSpan(
        Effect.gen(function* () {
          let pause = ASK_EVERY;
          while (true) {
            const result = yield* lookAtSite(projectId);
            const well = result === "ok" || result === "full";
            pause = well ? ASK_EVERY : Duration.min(Duration.times(pause, 2), ASK_AT_LEAST_EVERY);
            yield* Effect.sleep(pause);
          }
        }),
      ),
    ).pipe(Effect.asVoid);

  const launchFix = Effect.fn("O8CustomerReports.launchFix")(function* (report: SavedReport) {
    const { projectId } = report;
    const id = fixIdsOf(report);
    const threadId = ThreadId.make(id);
    const isThere = threads.getThreadShell(threadId).pipe(Effect.map((shell) => shell !== null));
    if (yield* isThere) return;
    const project = yield* projectOf(projectId);
    const modelSelection = yield* defaultModel(projectId, project.settings);
    if (modelSelection === null) {
      return yield* startFailed(
        "This project has no model to start with. Pick a default model in Settings.",
      );
    }
    const base = yield* freshBase(project.cwd);
    const mode = project.settings.defaultRuntimeMode;
    yield* launches
      .launch({
        commandId: CommandId.make(id),
        threadId,
        projectId,
        title: fixTitle(report),
        titleRenamed: true,
        modelSelection,
        // It works from a stranger's words, so it does not get full access.
        runtimeMode: runtimeModeRank(mode) > runtimeModeRank("auto") ? "auto" : mode,
        interactionMode: "default",
        workspaceStrategy: { type: "worktree", baseRef: base.ref, startFromOrigin: true },
        initialMessage: {
          messageId: MessageId.make(id),
          text: fixPrompt(report, base.branch),
          attachments: [],
        },
        // The owner asked for it, and a reviewer compares the work with what was asked.
        createdBy: "user",
        creationSource: "server",
      })
      .pipe(
        Effect.catch((cause) =>
          isThere.pipe(
            Effect.orElseSucceed(() => false),
            Effect.flatMap((there) => (there ? Effect.void : Effect.fail(asStartFailed(cause)))),
          ),
        ),
      );
  });

  /** Looks once at a report that has, or is about to get, a chat. */
  const step = Effect.fn("O8CustomerReports.step")(function* (key: ReportKey) {
    const report = yield* reportOf(key);
    if (report === undefined || report.threadId === null || isEnded(report)) return;

    if (report.status === "fixing" && !report.launched) {
      const started = yield* launchFix(report).pipe(Effect.result);
      yield* settle(
        report,
        started._tag === "Success"
          ? { launched: true }
          : {
              status: "new",
              threadId: null,
              stopped: { reason: "could-not-start", detail: describe(started.failure) },
            },
      );
      yield* watch(report.projectId);
      return;
    }

    const thread = yield* threads.getThreadShell(report.threadId);
    const pulls = yield* readPulls(report.projectId, report.pullRequest, thread).pipe(
      Effect.tapError((cause) =>
        Effect.logInfo("a customer report's pull request could not be read", {
          reportId: report.id,
          cause,
        }),
      ),
      Effect.orElseSucceed(() => null),
    );
    const verdict = judgeJob({
      job: report,
      thread,
      pulls,
      now: DateTime.toEpochMillis(yield* DateTime.now),
    });
    const pullRequest = verdict.pull?.pullRequest ?? report.pullRequest;
    if (verdict.type === "going") {
      const same =
        pullRequest?.number === report.pullRequest?.number &&
        pullRequest?.state === report.pullRequest?.state;
      if (report.status === "fixing" ? same : verdict.doing === "unreadable") return;
      yield* settle(report, { status: "fixing", stopped: null, pullRequest });
    } else if (verdict.type === "merged") {
      const endedAt = verdict.pull.endedAt ?? (yield* nowIso);
      yield* settle(report, { status: "fixed", stopped: null, pullRequest, endedAt });
    } else {
      if (report.status === "new" && report.stopped?.reason === verdict.reason) return;
      const { reason, detail } = verdict;
      yield* settle(report, { status: "new", pullRequest, stopped: { reason, detail } });
    }
    if ((yield* reportOf(key))?.status !== report.status) yield* watch(report.projectId);
  });

  // One worker for every report, so none is ever started or decided twice at once.
  const worker = yield* makeDrainableWorker((key: ReportKey) =>
    step(key).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("a customer report could not be looked at", { ...key, cause }),
      ),
    ),
  );

  const lookWhere = (matches: (report: SavedReport) => boolean) =>
    Effect.flatMap(store.get, ({ reports }) =>
      Effect.forEach(
        reports.filter((report) => report.threadId !== null && !isEnded(report) && matches(report)),
        ({ projectId, id }) => worker.enqueue({ projectId, id }),
        { discard: true },
      ),
    );

  const setSite: CustomerReportsService["Service"]["setSite"] = Effect.fn(
    "O8CustomerReports.setSite",
  )(function* (input) {
    const { projectId } = input;
    const old = yield* siteOf(projectId);
    if (input.address === null) {
      yield* save((saved) =>
        Effect.succeed({
          sites: saved.sites.filter((site) => site.projectId !== projectId),
          reports: saved.reports.filter((report) => report.projectId !== projectId),
        }),
      );
      yield* FiberMap.remove(watches, projectId);
      yield* setHealth(projectId, null);
      if (old !== undefined) yield* forgetSecret(old);
      return;
    }
    yield* projectOf(projectId);
    const typed = input.address ?? old?.address;
    const address = typed === undefined ? null : reportSite.parseAddress(typed);
    if (address === null) {
      return yield* refuse(
        typed === undefined
          ? "Add the site's address first."
          : "That is not an https address a site can have.",
      );
    }
    const site = { projectId, address: address.href };
    const secret = input.secret === undefined ? undefined : Redacted.value(input.secret).trim();
    if (secret !== undefined && !/^[\x21-\x7e]{16,500}$/u.test(secret)) {
      return yield* refuse("That secret does not fit. Use 16 characters or more, without spaces.");
    }
    if (secret !== undefined) {
      yield* secrets.set(yield* secretName(site), new TextEncoder().encode(secret));
    }
    const sameSite = old !== undefined && originOf(old.address) === address.origin;
    if (old !== undefined && !sameSite) yield* forgetSecret(old);
    yield* save((saved) => {
      const next: SavedSite = {
        ...site,
        enabled: input.enabled ?? old?.enabled ?? true,
        hasSecret: secret !== undefined || (sameSite && old.hasSecret),
        cursor: old?.address === site.address ? old.cursor : null,
      };
      return Effect.succeed({
        sites: [...saved.sites.filter((other) => other.projectId !== projectId), next],
        // Another site's reports, with ids of its own.
        reports: sameSite
          ? saved.reports
          : saved.reports.filter((report) => report.projectId !== projectId),
      });
    });
    yield* setHealth(projectId, "checking");
    yield* watch(projectId);
  }, Effect.mapError(asRefusal));

  const change = Effect.fn("O8CustomerReports.change")(function* (
    key: ReportKey,
    next: (report: SavedReport) => Effect.Effect<SavedReport, O8CustomerReportsError>,
  ) {
    yield* save((saved) =>
      Effect.gen(function* () {
        const report = saved.reports.find(isSame(key));
        if (report === undefined) return yield* refuse("That report is no longer here.");
        const changed = yield* next(report);
        if (changed === report) return saved;
        // The newest change goes last, which is also the order ended ones are dropped in.
        const reports = [...saved.reports.filter((other) => other !== report), changed];
        return { ...saved, reports: trimEnded(reports, key.projectId) };
      }),
    );
    const changed = yield* reportOf(key);
    if (changed === undefined) return yield* refuse("That report is no longer here.");
    return publicReport(changed);
  });

  const mark: CustomerReportsService["Service"]["mark"] = Effect.fn("O8CustomerReports.mark")(
    function* ({ projectId, id, as }, caller) {
      const endedAt = as === "new" ? null : yield* nowIso;
      const fixes = (yield* store.get).reports.find(
        (report) => caller !== null && report.threadId === caller,
      );
      // A chat from an earlier try is no longer the report's own, but it read a stranger's words.
      const isFixChat = caller !== null && isReportFixChat(caller);
      if (isFixChat && (fixes === undefined || !isSame(fixes)({ projectId, id }))) {
        return yield* refuse("This chat is about one report. It cannot change another.");
      }
      const report = yield* change({ projectId, id }, (current) => {
        if (current.status === as) return Effect.succeed(current);
        if (current.status === "fixing" && !(as === "closed" && fixes !== undefined)) {
          return Effect.fail(refuse("A chat is fixing that one. It is fixed when that merges."));
        }
        return Effect.succeed({ ...current, status: as, stopped: null, endedAt });
      });
      yield* watch(projectId);
      return report;
    },
  );

  const fix = Effect.fn("O8CustomerReports.fix")(function* (key: ReportKey) {
    yield* projectOf(key.projectId).pipe(Effect.mapError(asRefusal));
    const startedAt = yield* nowIso;
    // The claim is on disk before anything starts, and a second tap finds it there.
    const report = yield* change(key, (current) => {
      if (current.status === "fixing") return Effect.succeed(current);
      if (current.status !== "new") return Effect.fail(refuse("That report has already ended."));
      const attempt = current.attempt + 1;
      return Effect.succeed({
        ...current,
        status: "fixing",
        attempt,
        threadId: ThreadId.make(fixIdsOf({ ...current, attempt })),
        launched: false,
        pullRequest: null,
        stopped: null,
        startedAt,
      });
    });
    yield* worker.enqueue(key);
    return report;
  });

  const reportsOf: CustomerReportsService["Service"]["reportsOf"] = Effect.fn(
    "O8CustomerReports.reportsOf",
  )(function* (projectId) {
    const { reports } = yield* store.get;
    return reports.filter((report) => report.projectId === projectId).map(publicReport);
  });

  const move: CustomerReportsService["Service"]["move"] = Effect.fn("O8CustomerReports.move")(
    function* ({ move, ...key }) {
      if (move === "fix") return yield* fix(key);
      return yield* mark({ ...key, as: move === "close" ? "closed" : "new" }, null);
    },
  );

  const start = Effect.gen(function* () {
    yield* forkParked(
      Effect.flatMap(store.get, ({ sites }) =>
        Effect.forEach(sites, (site) => watch(site.projectId), { discard: true }),
      ),
    );
    yield* forkParked(
      Stream.runForEach(engine.streamDomainEvents, (event) =>
        event.type === "run.updated" ||
        event.type === "thread.pull-request-synced" ||
        event.type === "thread.pull-request-link-updated" ||
        event.type === "thread.deleted"
          ? lookWhere((report) => report.threadId === event.threadId)
          : Effect.void,
      ).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("customer reports event stream failed", { cause }),
        ),
      ),
    );
    yield* forkParked(
      lookWhere((report) => report.status === "fixing").pipe(
        Effect.repeat(Schedule.spaced(CHECK_EVERY)),
      ),
    );
    yield* forkParked(
      lookWhere((report) => report.status === "new").pipe(
        Effect.repeat(Schedule.spaced(ENDED_TRY_CHECK_EVERY)),
      ),
    );
  });

  return {
    service: CustomerReportsService.of({
      subscribe: Stream.zipLatestWith(
        store.changes,
        SubscriptionRef.changes(health),
        ({ sites, reports }, healths) => ({
          sites: sites.map(({ cursor: _cursor, ...site }) => ({
            ...site,
            health: healths.get(site.projectId) ?? "checking",
          })),
          reports: [
            ...reports.filter((report) => !isEnded(report)),
            ...sites.flatMap((site) =>
              reports
                .filter((report) => report.projectId === site.projectId && isEnded(report))
                .slice(-ENDED_SHOWN),
            ),
          ].map(publicReport),
        }),
      ),
      reportsOf,
      setSite,
      move,
      mark,
      check: lookWhere(() => true).pipe(
        Effect.andThen(worker.drain),
        Effect.andThen(store.get),
        Effect.flatMap(({ sites }) =>
          Effect.forEach(sites, (site) => lookAtSite(site.projectId), { discard: true }),
        ),
      ),
    }),
    start,
  };
});

const layerService = Layer.effect(
  CustomerReportsService,
  make.pipe(
    Effect.tap(({ start }) => start),
    Effect.map(({ service }) => service),
  ),
);

export const layer = layerService.pipe(Layer.provide(ReportSite.layer));
