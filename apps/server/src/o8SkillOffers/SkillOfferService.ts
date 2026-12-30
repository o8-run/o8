/**
 * Notices a job the owner keeps asking for and offers to save it as a skill. The idea and the
 * card's design are Phil Pitus's (https://x.com/pitus_/status/2131039108982038843).
 */
import { ModelSelection } from "@oper8/contracts/modelSelection";
import type { ProjectId, RunId, ThreadId } from "@oper8/contracts/baseSchemas";
import {
  type O8SkillOffer,
  O8SkillOffersError,
  type O8SkillOffersState,
} from "@oper8/contracts/o8SkillOffers";
import { randomUuidV4 } from "@oper8/provider-core/server/randomUuid";
import * as HostProcess from "@oper8/shared/HostProcess";
import { resolveProjectSettings } from "@oper8/shared/projectSettings";
import { scrubSecrets } from "@oper8/shared/telemetryScrub";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import {
  ProviderRegistry,
  registerO8TurnContextResolver,
  ServerConfig,
} from "../o8/extensionApi.ts";
import { FIX_CHAT_PREFIX } from "../o8CustomerReports/reportRules.ts";
import { resolveClaudeHomePath } from "../provider/Drivers/ClaudeHome.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import {
  alikeAsks,
  type AskRecord,
  countAsks,
  judgePrompt,
  LOOK_BACK_DAYS,
  parseJudgement,
  skillFile,
  skillPrompt,
} from "./skillOfferRules.ts";

const isoOf = (at: number) => DateTime.formatIso(DateTime.makeUnsafe(at));
const DAY_MS = 86_400_000;
const TURNED_DOWN_DAYS = 30;
/** The newest times the job was done show how it is done now; older ones cost tokens. */
const RECORDS_FOR_SKILL = 4;
const FOLLOW_UPS_WITHIN_MS = 6 * 60 * 60_000;

const Saved = Schema.Struct({
  enabled: Schema.Boolean,
  /** Jobs the owner said "Not now" to, known by the messages that asked for them. */
  turnedDown: Schema.Array(
    Schema.Struct({ until: Schema.Finite, messageIds: Schema.Array(Schema.String) }),
  ),
});
type Saved = typeof Saved.Type;
const SavedJson = Schema.fromJsonString(Saved);
const encodeSaved = Schema.encodeEffect(SavedJson);
const decodeModelSelection = Schema.decodeUnknownEffect(Schema.fromJsonString(ModelSelection));

interface OpenOffer {
  readonly offer: O8SkillOffer;
  readonly projectId: ProjectId;
  /** Newest first. */
  readonly messageIds: ReadonlyArray<string>;
}

interface State {
  readonly saved: Saved;
  readonly open: ReadonlyArray<OpenOffer>;
}

export class SkillOfferService extends Context.Service<
  SkillOfferService,
  {
    readonly subscribe: Stream.Stream<O8SkillOffersState>;
    readonly save: (input: { readonly offerId: string }) => Effect.Effect<void, O8SkillOffersError>;
    readonly dismiss: (input: { readonly offerId: string }) => Effect.Effect<void>;
    readonly setEnabled: (input: {
      readonly enabled: boolean;
    }) => Effect.Effect<void, O8SkillOffersError>;
  }
>()("oper8/o8SkillOffers/SkillOfferService") {}

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const sql = yield* SqlClient.SqlClient;
  const config = yield* ServerConfig.ServerConfig;
  const home = yield* HostProcess.HomeDirectory;
  const providers = yield* ProviderRegistry.ProviderRegistry;
  const settings = yield* ServerSettings.ServerSettingsService;
  const textGeneration = yield* TextGeneration.TextGeneration;
  const serviceScope = yield* Effect.scope;
  const savedPath = path.join(config.baseDir, "o8-skill-offers.json");
  const skillsDirectory = path.join(home, ".agents", "skills");
  const claudeHome = yield* resolveClaudeHomePath({ homePath: "" }, process.env);

  const state = yield* SubscriptionRef.make<State>({
    saved: yield* fs.readFileString(savedPath).pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(SavedJson)),
      Effect.orElseSucceed((): Saved => ({ enabled: true, turnedDown: [] })),
    ),
    open: [],
  });
  const checks = Semaphore.makeUnsafe(1);

  const writeSaved = Effect.fn("O8SkillOffers.writeSaved")(function* (saved: Saved) {
    const json = yield* encodeSaved(saved);
    yield* fs.makeDirectory(config.baseDir, { recursive: true });
    yield* fs.writeFileString(savedPath, `${json}\n`);
    yield* SubscriptionRef.update(state, (current) => ({ ...current, saved }));
  });

  const setStatus = (offerId: string, status: O8SkillOffer["status"]) =>
    SubscriptionRef.update(state, (current) => ({
      ...current,
      open: current.open.map((open) =>
        open.offer.id === offerId ? { ...open, offer: { ...open.offer, status } } : open,
      ),
    }));

  // A model call that reads only its prompt: the empty folder keeps it out of every checkout.
  const ask = Effect.fn("O8SkillOffers.ask")(function* (
    prompt: string,
    modelSelection: ModelSelection,
  ) {
    const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "o8-skill-offer-" });
    const reply = yield* textGeneration.generateTranscriptionPostProcessing({
      cwd,
      prompt,
      modelSelection,
    });
    return reply.transcription;
  }, Effect.scoped);

  const ownerAsks = Effect.fn("O8SkillOffers.ownerAsks")(function* (since: number) {
    const rows = yield* sql<{
      readonly messageId: string;
      readonly runId: string | null;
      readonly createdAt: string;
      readonly text: string | null;
    }>`
      SELECT
        message.message_id AS "messageId",
        message.run_id AS "runId",
        message.created_at AS "createdAt",
        substr(json_extract(message.payload_json, '$.text'), 1, 2000) AS "text"
      FROM orchestration_v2_projection_messages AS message
      JOIN orchestration_v2_projection_threads AS thread ON thread.thread_id = message.thread_id
      WHERE message.role = 'user'
        AND message.created_at > ${isoOf(since)}
        AND json_extract(message.payload_json, '$.createdBy') = 'user'
        AND json_extract(thread.payload_json, '$.lineage.relationshipToParent') IS NOT 'subagent'
        AND json_extract(thread.payload_json, '$.delegatedFrom') IS NULL
        AND substr(message.thread_id, 1, ${FIX_CHAT_PREFIX.length}) <> ${FIX_CHAT_PREFIX}
      ORDER BY message.created_at
    `;
    return rows.flatMap((row) => {
      const text = row.text?.trim() ?? "";
      // A slash command already is a saved way to ask, and an attachment note is not the owner's.
      return text.startsWith("/") || text.startsWith("[User attached one")
        ? []
        : [
            {
              messageId: row.messageId,
              runId: row.runId,
              text,
              at: Date.parse(row.createdAt),
            },
          ];
    });
  });

  const skillExists = (skill: string) =>
    Effect.forEach([skillsDirectory, path.join(claudeHome, "skills")], (directory) =>
      fs.exists(path.join(directory, skill)),
    ).pipe(Effect.map((found) => found.includes(true)));

  const check = Effect.fn("O8SkillOffers.check")(function* (input: {
    readonly threadId: ThreadId;
    readonly projectId: ProjectId;
    readonly runId: RunId;
  }) {
    const now = yield* Clock.currentTimeMillis;
    const asks = yield* ownerAsks(now - LOOK_BACK_DAYS * DAY_MS);
    const newest = asks.findLast((candidate) => candidate.runId === input.runId);
    if (newest === undefined) return;
    const alike = alikeAsks(
      newest,
      asks.filter((candidate) => candidate.at < newest.at),
    );
    if (alike.length === 0) return;

    const known = new Map(
      (yield* providers.getProviders)
        .flatMap((provider) => provider.skills)
        .map((skill) => [
          skill.name,
          `${skill.name}: ${(skill.description ?? "").replaceAll(/\s+/gu, " ").slice(0, 90)}`,
        ]),
    );
    const serverSettings = yield* settings.getSettings;
    const judged = parseJudgement(
      yield* ask(
        judgePrompt({ newest, alike, skills: [...known.values()] }),
        resolveProjectSettings(serverSettings, input.projectId).settings
          .textGenerationModelSelection,
      ),
      alike,
    );
    if (judged === null || known.has(judged.skill) || (yield* skillExists(judged.skill))) return;
    const counted = countAsks([newest, ...judged.same].map((same) => same.at));
    if (counted === null) return;

    const messageIds = [newest, ...judged.same]
      .toSorted((a, b) => b.at - a.at)
      .map((same) => same.messageId);
    const { open, saved } = yield* SubscriptionRef.get(state);
    if (!saved.enabled) return;
    const isSameJob = (ids: ReadonlyArray<string>) => ids.some((id) => messageIds.includes(id));
    const declined = saved.turnedDown.find((job) => job.until > now && isSameJob(job.messageIds));
    if (declined !== undefined) {
      // Remember this one too, or the job comes back once the messages it was known by are old.
      yield* writeSaved({
        ...saved,
        turnedDown: saved.turnedDown.map((job) =>
          job === declined
            ? { ...job, messageIds: [...new Set([...job.messageIds, ...messageIds])] }
            : job,
        ),
      });
      return;
    }
    if (open.some((other) => other.offer.status !== "offered" && isSameJob(other.messageIds))) {
      return;
    }
    const id = yield* randomUuidV4;
    yield* SubscriptionRef.update(state, (current) => ({
      ...current,
      open: [
        // One offer a chat, and a job asked for again elsewhere brings its offer along.
        ...current.open.filter(
          (other) =>
            other.offer.status !== "offered" ||
            (other.offer.threadId !== input.threadId && !isSameJob(other.messageIds)),
        ),
        {
          offer: {
            id,
            threadId: input.threadId,
            skill: judged.skill,
            job: judged.job,
            ...counted,
            status: "offered" as const,
          },
          projectId: input.projectId,
          messageIds,
        },
      ],
    }));
  });

  const recordOf = Effect.fn("O8SkillOffers.recordOf")(function* (
    messageId: string,
    askedAgain: ReadonlyArray<string>,
  ) {
    const [asked] = yield* sql<{
      readonly threadId: string;
      readonly createdAt: string;
      readonly text: string;
    }>`
      SELECT
        thread_id AS "threadId",
        created_at AS "createdAt",
        substr(json_extract(payload_json, '$.text'), 1, 2000) AS "text"
      FROM orchestration_v2_projection_messages
      WHERE message_id = ${messageId}
    `;
    if (asked === undefined) return null;
    const at = Date.parse(asked.createdAt);
    const messages = yield* sql<{
      readonly messageId: string;
      readonly runId: string | null;
      readonly role: string;
      readonly text: string;
    }>`
      SELECT
        message_id AS "messageId",
        run_id AS "runId",
        role,
        substr(json_extract(payload_json, '$.text'), 1, 1500) AS "text"
      FROM orchestration_v2_projection_messages
      WHERE thread_id = ${asked.threadId}
        AND created_at >= ${asked.createdAt}
        AND created_at < ${isoOf(at + FOLLOW_UPS_WITHIN_MS)}
        AND (role = 'assistant' OR json_extract(payload_json, '$.createdBy') = 'user')
      ORDER BY created_at, message_id
      LIMIT 200
    `;
    const next = messages.findIndex(
      (message) => message.messageId !== messageId && askedAgain.includes(message.messageId),
    );
    const span = next < 0 ? messages : messages.slice(0, next);
    const runIds = [...new Set(span.flatMap((message) => message.runId ?? []))].slice(0, 6);
    const steps =
      runIds.length === 0
        ? []
        : yield* sql<{ readonly tool: string | null; readonly input: string | null }>`
            SELECT
              json_extract(payload_json, '$.toolName') AS "tool",
              substr(
                coalesce(
                  json_extract(payload_json, '$.input'),
                  json_extract(payload_json, '$.fileName')
                ),
                1,
                240
              ) AS "input"
            FROM orchestration_v2_projection_turn_items
            WHERE run_id IN ${sql.in(runIds)}
              AND type IN ('dynamic_tool', 'command_execution', 'file_change')
              AND status = 'completed'
            ORDER BY ordinal
            LIMIT 400
          `;
    const lines = [
      ...new Set(
        steps.map(({ tool, input }) =>
          `${tool === null ? "" : `${tool}: `}${input ?? ""}`.replaceAll(/\s+/gu, " ").trim(),
        ),
      ),
    ].filter((line) => line !== "");
    return {
      at,
      request: asked.text,
      followUps: span
        .filter((message) => message.role === "user" && message.messageId !== messageId)
        .slice(0, 8)
        .map((message) => message.text.replaceAll(/\s+/gu, " ").slice(0, 500)),
      // The start shows how the job is found, the end how it is finished.
      steps: lines.length <= 60 ? lines : [...lines.slice(0, 35), "…", ...lines.slice(-25)],
      answer: span.findLast((message) => message.role === "assistant")?.text ?? "",
    } satisfies AskRecord;
  });

  const writeSkill = Effect.fn("O8SkillOffers.writeSkill")(function* (skill: string, file: string) {
    const directory = path.join(skillsDirectory, skill);
    yield* fs.makeDirectory(skillsDirectory, { recursive: true });
    // Not recursive, so a skill that is already there fails this instead of being written over.
    yield* fs.makeDirectory(directory);
    yield* Effect.gen(function* () {
      yield* fs.writeFileString(path.join(directory, "SKILL.md"), file);
      if (!(yield* fs.exists(claudeHome))) return;
      // Claude Code reads only its own folder; the other agents share this one.
      const claudeSkill = path.join(claudeHome, "skills", skill);
      yield* fs.makeDirectory(path.join(claudeHome, "skills"), { recursive: true });
      yield* fs
        .symlink(directory, claudeSkill)
        .pipe(Effect.catch(() => fs.copy(directory, claudeSkill)));
    }).pipe(
      // Half a skill would stand in the way of trying again.
      Effect.onError(() => fs.remove(directory, { recursive: true }).pipe(Effect.ignore)),
    );
  });

  const saveSkill = Effect.fn("O8SkillOffers.saveSkill")(function* (open: OpenOffer) {
    const records = yield* Effect.forEach(
      open.messageIds.slice(0, RECORDS_FOR_SKILL),
      (messageId) => recordOf(messageId, open.messageIds),
    );
    const [thread] = yield* sql<{
      readonly modelSelection: string;
      readonly worktreePath: string | null;
      readonly workspaceRoot: string | null;
    }>`
      SELECT
        json_extract(thread.payload_json, '$.modelSelection') AS "modelSelection",
        json_extract(thread.payload_json, '$.worktreePath') AS "worktreePath",
        project.workspace_root AS "workspaceRoot"
      FROM orchestration_v2_projection_threads AS thread
      LEFT JOIN projection_projects AS project
        ON project.project_id = json_extract(thread.payload_json, '$.projectId')
      WHERE thread.thread_id = ${open.offer.threadId}
    `;
    const prompt = scrubSecrets(
      skillPrompt(
        open.offer.job,
        records.filter((record) => record !== null),
      ),
    );
    const { textGenerationModelSelection } = resolveProjectSettings(
      yield* settings.getSettings,
      open.projectId,
    ).settings;
    const reply = yield* decodeModelSelection(thread?.modelSelection).pipe(
      Effect.flatMap((chatModel) => ask(prompt, chatModel)),
      // Not every chat model can answer outside a chat.
      Effect.catch(() => ask(prompt, textGenerationModelSelection)),
    );
    const file = skillFile(open.offer.skill, scrubSecrets(reply));
    if (file === null) {
      return yield* new O8SkillOffersError({ message: "The model's reply was not a skill." });
    }
    yield* writeSkill(open.offer.skill, file);
    const cwd = thread?.worktreePath ?? thread?.workspaceRoot;
    if (cwd != null) yield* providers.rescanWorkspace(cwd);
  });

  const unregister = registerO8TurnContextResolver("o8.skill-offers", (input) =>
    SubscriptionRef.get(state).pipe(
      Effect.flatMap(({ saved }) =>
        saved.enabled
          ? checks
              .withPermits(1)(check(input))
              .pipe(
                Effect.catchCause((cause) =>
                  Effect.logWarning("oper8 skill offer check failed", { cause }),
                ),
                Effect.forkIn(serviceScope),
              )
          : Effect.void,
      ),
      Effect.as(undefined),
    ),
  );
  yield* Scope.addFinalizer(serviceScope, Effect.sync(unregister));

  return SkillOfferService.of({
    subscribe: SubscriptionRef.changes(state).pipe(
      Stream.map(({ saved, open }) => ({
        enabled: saved.enabled,
        offers: open.map(({ offer }) => offer),
      })),
    ),
    save: Effect.fn("O8SkillOffers.save")(function* ({ offerId }) {
      const open = (yield* SubscriptionRef.get(state)).open.find(
        ({ offer }) => offer.id === offerId,
      );
      if (open === undefined) {
        return yield* new O8SkillOffersError({ message: "This offer is no longer open." });
      }
      if (open.offer.status === "saving" || open.offer.status === "saved") return;
      yield* setStatus(offerId, "saving");
      yield* saveSkill(open).pipe(
        Effect.andThen(setStatus(offerId, "saved")),
        Effect.catchCause((cause) =>
          Effect.logWarning("oper8 skill could not be saved", { cause }).pipe(
            Effect.andThen(setStatus(offerId, "failed")),
          ),
        ),
        Effect.forkIn(serviceScope),
      );
    }),
    dismiss: Effect.fn("O8SkillOffers.dismiss")(function* ({ offerId }) {
      const { open, saved } = yield* SubscriptionRef.get(state);
      const closing = open.find(({ offer }) => offer.id === offerId);
      if (closing === undefined || closing.offer.status === "saving") return;
      yield* SubscriptionRef.update(state, (current) => ({
        ...current,
        open: current.open.filter((other) => other !== closing),
      }));
      if (closing.offer.status !== "offered") return;
      const now = yield* Clock.currentTimeMillis;
      yield* writeSaved({
        ...saved,
        turnedDown: [
          ...saved.turnedDown.filter((job) => job.until > now),
          { until: now + TURNED_DOWN_DAYS * DAY_MS, messageIds: closing.messageIds },
        ],
      }).pipe(
        Effect.catch((cause) => Effect.logWarning("oper8 skill offers not saved", { cause })),
      );
    }),
    setEnabled: Effect.fn("O8SkillOffers.setEnabled")(function* ({ enabled }) {
      const { saved } = yield* SubscriptionRef.get(state);
      yield* writeSaved({ ...saved, enabled }).pipe(
        Effect.tapError((cause) => Effect.logWarning("oper8 skill offers not saved", { cause })),
        Effect.mapError(() => new O8SkillOffersError({ message: "Could not save the setting." })),
      );
      if (enabled) return;
      yield* SubscriptionRef.update(state, (current) => ({
        ...current,
        open: current.open.filter(({ offer }) => offer.status !== "offered"),
      }));
    }),
  });
});

export const layer = Layer.effect(SkillOfferService, make);
