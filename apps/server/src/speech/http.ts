import {
  AuthFilesystemReadScope,
  AuthOrchestrationOperateScope,
  AuthSettingsWriteScope,
  type AuthEnvironmentScope,
} from "@oper8/contracts/auth";
import {
  EnvironmentAuthenticatedPrincipal,
  EnvironmentHttpApi,
  EnvironmentVoiceBodyLimit,
} from "@oper8/contracts/environmentHttp";
import { TextGenerationError } from "@oper8/contracts/git";
import { SpeechSynthesisError, type SpeechSynthesisCatalog } from "@oper8/contracts/readAloud";
import { requiredScopesForServerSettingsPatch } from "@oper8/contracts/settings";
import type { EnvironmentSpeechModels } from "@oper8/contracts/speech";
import { hasM4aHeader } from "@oper8/shared/m4a";
import { decodeSpeechUpload } from "@oper8/shared/speech";
import * as ByteSize from "effect/ByteSize";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";

import {
  annotateEnvironmentRequest,
  failEnvironmentInternal,
  failEnvironmentNotFound,
  failEnvironmentInvalidRequest,
  requireEnvironmentScope,
} from "../auth/http.ts";
import * as SpeechPostProcessing from "./postProcessing.ts";
import { brain, symonBriefing, symonTalk, symonThreads } from "./symonBrain.ts";
import * as SymonConversation from "./symonConversation.ts";
import * as BotService from "../o8Bots/BotService.ts";
import * as SymonJobs from "./symonJobs.ts";
import { localCall, lockedCall, openSymonLive, type SymonMemory } from "./symonLive.ts";

/** How long a call waits on a bot before Symon moves on; the answer still lands in its chat. */
const CALL_BOT_WAIT_MS = 75_000;
const LOCAL_CALLS_KEPT = 4;
import * as CloudSpeech from "./CloudSpeech.ts";
import * as OpenRouterSignIn from "./OpenRouterSignIn.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as LocalSpeechSynthesis from "./LocalSpeechSynthesis.ts";
import * as SpeechModelStore from "./SpeechModelStore.ts";
import * as SpeechService from "./SpeechService.ts";
import * as MathSpeech from "./MathSpeech.ts";
import * as SpeechSynthesisStreams from "./synthesisStreams.ts";
import { rawAsset } from "../rawAsset.ts";

const parseAudio = Option.liftThrowable(decodeSpeechUpload);
const isTextGenerationError = Schema.is(TextGenerationError);

// The body is buffered in memory, so it keeps a bound: about 4.6 hours of 16 kHz Float32 PCM,
// far past any dictation, rather than the default API limit.
const MAX_TRANSCRIBE_BODY_BYTES = 1024 * 1024 * 1024;

const bodyLimit = Layer.succeed(EnvironmentVoiceBodyLimit, (effect) =>
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    if (Number(request.headers["content-length"]) > MAX_TRANSCRIBE_BODY_BYTES)
      return yield* failEnvironmentInvalidRequest("invalid_audio");
    return yield* effect.pipe(
      Effect.provideService(
        HttpServerRequest.MaxBodySize,
        ByteSize.bytes(MAX_TRANSCRIBE_BODY_BYTES),
      ),
    );
  }),
);

const mapSpeechError = <A, R>(effect: Effect.Effect<A, SpeechService.SpeechError, R>) =>
  effect.pipe(
    Effect.catchTags({
      SpeechInvalidAudioError: () => failEnvironmentInvalidRequest("invalid_audio"),
      SpeechUnsupportedPlatformError: () => failEnvironmentInvalidRequest("speech_unavailable"),
      SpeechBusyError: () => failEnvironmentInvalidRequest("speech_busy"),
      SpeechDownloadCancelledError: () => failEnvironmentInvalidRequest("speech_busy"),
      SpeechModelNotFoundError: () => failEnvironmentInvalidRequest("invalid_command"),
      SpeechModelUnmatchedError: () => failEnvironmentInvalidRequest("speech_model_unmatched"),
      SpeechOperationError: (error) =>
        failEnvironmentInternal(
          "internal_error",
          error,
          error.operation === "model download"
            ? SpeechModelStore.describeSpeechModelDownloadFailure(error.cause)
            : undefined,
        ),
    }),
  );

// A linked model's origin is a path on this machine; only filesystem readers may see it.
// Untraced: it runs inside each handler's own span.
const withoutHostPaths = Effect.fnUntraced(function* <Fields extends EnvironmentSpeechModels>({
  models,
  ...fields
}: Fields) {
  const session = yield* EnvironmentAuthenticatedPrincipal;
  return {
    ...fields,
    models: session.scopes.has(AuthFilesystemReadScope)
      ? models
      : models.map(({ linkedFrom: _, ...model }) => model),
  };
});

// Untraced: it runs inside each handler's own span.
const withoutCatalogHostPaths = Effect.fnUntraced(function* (catalog: SpeechSynthesisCatalog) {
  const session = yield* EnvironmentAuthenticatedPrincipal;
  if (session.scopes.has(AuthFilesystemReadScope)) return catalog;
  return {
    ...catalog,
    models: catalog.models.map(({ install, ...model }) => {
      if (!install) return model;
      const { linkedFrom: _, ...visible } = install;
      return { ...model, install: visible };
    }),
  };
});

const OPENROUTER_CALLBACK_PATH = "/api/voice/cloud/openrouter/callback";

/** OpenRouter returns only to https, or to this machine over http. */
function isOpenRouterCallback(value: string) {
  try {
    const url = new URL(value);
    return (
      url.pathname === OPENROUTER_CALLBACK_PATH &&
      !url.username &&
      !url.password &&
      (url.protocol === "https:" || (url.protocol === "http:" && url.hostname === "localhost"))
    );
  } catch {
    return false;
  }
}

const SIGN_IN_PAGE_HEADERS = {
  "cache-control": "no-store",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "content-security-policy":
    "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
};

const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);

const signInTemplate = rawAsset("speech/signIn.raw.html");

function signInPage(title: string, detail: string) {
  return signInTemplate.replace(/__(title|detail)__/g, (_, key) =>
    escapeHtml(key === "title" ? title : detail),
  );
}

export const speechHttpApiLayer = HttpApiBuilder.group(
  EnvironmentHttpApi,
  "voice",
  Effect.fnUntraced(function* (handlers) {
    const speech = yield* SpeechService.SpeechService;
    const cloud = yield* CloudSpeech.CloudSpeech;
    const openRouter = yield* OpenRouterSignIn.OpenRouterSignIn;
    const environment = yield* ServerEnvironment.ServerEnvironment;
    const local = yield* LocalSpeechSynthesis.LocalSpeechSynthesis;
    // Estimated words can be timed on this environment once its word timing model is installed.
    const withWordTiming = Effect.fnUntraced(function* (catalog: SpeechSynthesisCatalog) {
      if (catalog.wordTimings === "provider") return catalog;
      const wordTimingModel = yield* local.wordTiming;
      return wordTimingModel ? { ...catalog, wordTimingModel } : catalog;
    });
    const synthesisStreams = yield* SpeechSynthesisStreams.SpeechSynthesisStreams;
    const mathSpeech = yield* MathSpeech.MathSpeech;
    const mapInstallError =
      (includeDownloadDetail = false) =>
      <A, R>(effect: Effect.Effect<A, LocalSpeechSynthesis.LocalSynthesisInstallError, R>) =>
        effect.pipe(
          Effect.catchTags({
            LocalSynthesisUnknownModel: () => failEnvironmentInvalidRequest("invalid_command"),
            LocalSynthesisModelNotFound: () => failEnvironmentInvalidRequest("invalid_command"),
            LocalSynthesisBusy: () => failEnvironmentInvalidRequest("speech_busy"),
            LocalSynthesisUnsupportedPlatform: () =>
              failEnvironmentInvalidRequest("speech_unavailable"),
            LocalSynthesisInstallFailed: (error) =>
              failEnvironmentInternal(
                "internal_error",
                error,
                includeDownloadDetail
                  ? SpeechModelStore.describeSpeechModelDownloadFailure(error.cause)
                  : undefined,
              ),
          }),
        );
    const postProcessing = yield* SpeechPostProcessing.SpeechPostProcessing;
    const shared = yield* Effect.serviceOption(SymonConversation.SymonConversation);
    const symon = Option.isSome(shared) ? shared.value : yield* SymonConversation.make;
    // Optional so a server without oper8's bot extension still serves voice.
    const bots = yield* Effect.serviceOption(BotService.BotService);
    const symonThreadWork = yield* Effect.serviceOption(SymonJobs.SymonThreads);
    /** What Symon knows when a call opens: his memory, their bots and what he still owes them. */
    const callContext = Effect.gen(function* () {
      // The call starts without memory rather than wait on a slow box.
      const memory = yield* brain("memory", []).pipe(
        Effect.map((value) => value as SymonMemory),
        Effect.timeout("4 seconds"),
        Effect.orElseSucceed(() => null),
      );
      const roster = Option.isNone(bots)
        ? []
        : yield* bots.value.getState.pipe(
            Effect.map((state) =>
              state.bots
                .filter((bot) => bot.archivedAt === null)
                .map((bot) => ({
                  name: bot.name,
                  handle: bot.handle,
                  role: (bot.instructions.split("\n").find((line) => line.trim()) ?? "")
                    .trim()
                    .slice(0, 160),
                })),
            ),
            Effect.orElseSucceed(() => []),
          );
      return { memory, roster, asked: yield* symon.unanswered };
    });
    // One entry per call in progress: the same words each turn are what lets the model reuse them.
    const localCalls = new Map<string, ReturnType<typeof localCall>>();
    const guard = Effect.fnUntraced(function* (
      endpoint: string,
      scope: AuthEnvironmentScope = AuthOrchestrationOperateScope,
    ) {
      yield* annotateEnvironmentRequest(endpoint);
      yield* requireEnvironmentScope(scope);
    });
    return handlers
      .handle(
        "synthesisModels",
        Effect.fn("environment.voice.synthesisModels")(function* (args) {
          yield* guard(args.endpoint.identifier);
          const catalog =
            args.params.provider === "local"
              ? yield* local.catalog.pipe(Effect.flatMap(withoutCatalogHostPaths))
              : yield* cloud.synthesisModels(args.params.provider).pipe(
                  Effect.catchTags({
                    SpeechSynthesisError: (error) =>
                      Effect.fail(
                        new SpeechSynthesisError({
                          provider: error.provider,
                          reason: error.reason,
                        }),
                      ),
                    ServerSettingsError: (error) =>
                      failEnvironmentInternal("internal_error", error),
                  }),
                );
          return yield* withWordTiming(catalog);
        }),
      )
      .handle(
        "startSynthesis",
        Effect.fn("environment.voice.startSynthesis")(function* (args) {
          yield* guard(args.endpoint.identifier);
          const token = yield* synthesisStreams.start(args.params.provider, args.payload).pipe(
            Effect.catchTags({
              SpeechSynthesisError: (error) =>
                Effect.fail(
                  new SpeechSynthesisError({ provider: error.provider, reason: error.reason }),
                ),
              ServerSettingsError: (error) => failEnvironmentInternal("internal_error", error),
            }),
          );
          return { token };
        }),
      )
      .handle(
        "synthesisTimings",
        Effect.fn("environment.voice.synthesisTimings")(function* (args) {
          yield* guard(args.endpoint.identifier);
          return yield* synthesisStreams.timings(
            args.payload.token,
            args.payload.after,
            args.payload.levelsAfter,
          );
        }),
      )
      .handle(
        "speakMath",
        Effect.fn("environment.voice.speakMath")(function* (args) {
          yield* guard(args.endpoint.identifier);
          return {
            words: yield* mathSpeech.speak(args.payload.formulas, args.payload.language),
          };
        }),
      )
      .handle(
        "prepareSynthesisModel",
        Effect.fn("environment.voice.prepareSynthesisModel")(function* (args) {
          yield* guard(args.endpoint.identifier);
          yield* local.prepare(args.payload.model);
        }),
      )
      .handle(
        "downloadSynthesisModel",
        Effect.fn("environment.voice.downloadSynthesisModel")(function* (args) {
          yield* guard(args.endpoint.identifier, AuthSettingsWriteScope);
          return yield* local
            .download(args.payload.modelId)
            .pipe(
              mapInstallError(true),
              Effect.flatMap(withoutCatalogHostPaths),
              Effect.flatMap(withWordTiming),
            );
        }),
      )
      .handle(
        "cancelSynthesisModel",
        Effect.fn("environment.voice.cancelSynthesisModel")(function* (args) {
          yield* guard(args.endpoint.identifier, AuthSettingsWriteScope);
          return yield* local
            .cancel(args.payload.modelId)
            .pipe(Effect.flatMap(withoutCatalogHostPaths), Effect.flatMap(withWordTiming));
        }),
      )
      .handle(
        "removeSynthesisModel",
        Effect.fn("environment.voice.removeSynthesisModel")(function* (args) {
          yield* guard(args.endpoint.identifier, AuthSettingsWriteScope);
          return yield* local
            .remove(args.payload.modelId)
            .pipe(
              mapInstallError(),
              Effect.flatMap(withoutCatalogHostPaths),
              Effect.flatMap(withWordTiming),
            );
        }),
      )
      .handle(
        "linkSynthesisModels",
        Effect.fn("environment.voice.linkSynthesisModels")(function* (args) {
          yield* guard(args.endpoint.identifier, AuthSettingsWriteScope);
          // The request names a path on this machine and the result reveals what is there.
          yield* requireEnvironmentScope(AuthFilesystemReadScope);
          return yield* local.link(args.payload.path).pipe(mapInstallError(true));
        }),
      )
      .handle(
        "cloudKeys",
        Effect.fn("environment.voice.cloudKeys")(function* (args) {
          yield* guard(args.endpoint.identifier);
          return yield* cloud
            .configured(args.query.warm)
            .pipe(Effect.catch((error) => failEnvironmentInternal("internal_error", error)));
        }),
      )
      .handle(
        "setCloudKey",
        Effect.fn("environment.voice.setCloudKey")(function* (args) {
          yield* guard(args.endpoint.identifier, AuthSettingsWriteScope);
          // The key is a setting, so saving it needs what the same settings patch would.
          const { key } = args.payload;
          const value = key === null || Redacted.isRedacted(key) ? "" : key;
          for (const scope of requiredScopesForServerSettingsPatch({
            cloudSpeechCredentials: { [args.params.provider]: value },
          })) {
            yield* requireEnvironmentScope(scope);
          }
          yield* cloud
            .setKey(args.params.provider, args.payload.key)
            .pipe(Effect.catch((error) => failEnvironmentInternal("internal_error", error)));
        }),
      )
      .handle(
        "startOpenRouterSignIn",
        Effect.fn("environment.voice.startOpenRouterSignIn")(function* (args) {
          // Signing in saves a key, so it needs what saving one does.
          yield* guard(args.endpoint.identifier, AuthSettingsWriteScope);
          for (const scope of requiredScopesForServerSettingsPatch({
            cloudSpeechCredentials: { openrouter: "key" },
          }))
            yield* requireEnvironmentScope(scope);
          const { callbackUrl } = args.payload;
          if (callbackUrl !== null && !isOpenRouterCallback(callbackUrl))
            return yield* failEnvironmentInvalidRequest("invalid_command");
          const { label } = yield* environment.getDescriptor;
          return yield* openRouter.start({ callbackUrl, label: `oper8 (${label})` });
        }),
      )
      .handle(
        "finishOpenRouterSignIn",
        Effect.fn("environment.voice.finishOpenRouterSignIn")(function* (args) {
          yield* guard(args.endpoint.identifier, AuthSettingsWriteScope);
          yield* openRouter.finish(args.payload.state, args.payload.code);
        }),
      )
      .handle(
        "openRouterSignInStatus",
        Effect.fn("environment.voice.openRouterSignInStatus")(function* (args) {
          yield* guard(args.endpoint.identifier, AuthSettingsWriteScope);
          return { status: yield* openRouter.status(args.payload.state) };
        }),
      )
      .handleRaw(
        "openRouterCallback",
        Effect.fn("environment.voice.openRouterCallback")(function* ({ request }) {
          const url = new URL(request.url, "http://localhost");
          const state = url.searchParams.get("state");
          const code = url.searchParams.get("code");
          const outcome =
            state && code ? yield* openRouter.finish(state, code).pipe(Effect.result) : undefined;
          const signedIn = outcome?._tag === "Success";
          return HttpServerResponse.text(
            signInPage(
              signedIn ? "Signed in to OpenRouter" : "OpenRouter sign-in didn’t finish",
              signedIn
                ? "Return to oper8. You can close this tab."
                : outcome?._tag === "Failure"
                  ? outcome.failure.message
                  : "OpenRouter didn’t send a sign-in. Return to oper8 and sign in again.",
            ),
            {
              status: signedIn ? 200 : 400,
              contentType: "text/html; charset=utf-8",
              headers: SIGN_IN_PAGE_HEADERS,
            },
          );
        }),
      )
      .handle(
        "cloudModels",
        Effect.fn("environment.voice.cloudModels")(function* (args) {
          yield* guard(args.endpoint.identifier);
          return { models: yield* cloud.models };
        }),
      )
      .handle(
        "transcribeCloud",
        Effect.fn("environment.voice.transcribeCloud")(function* (args) {
          yield* guard(args.endpoint.identifier);
          const decoded = parseAudio(args.payload);
          if (Option.isNone(decoded)) return yield* failEnvironmentInvalidRequest("invalid_audio");
          if (decoded.value.encoding === "m4a" && !hasM4aHeader(decoded.value.audio))
            return yield* failEnvironmentInvalidRequest("invalid_audio");
          const text = yield* cloud
            .transcribe(
              args.params.provider,
              decoded.value.audio,
              decoded.value.options,
              args.query.model,
              decoded.value.encoding,
            )
            .pipe(
              Effect.catchTags({
                ServerSettingsError: (error) => failEnvironmentInternal("internal_error", error),
                SpeechInvalidAudioError: () => failEnvironmentInvalidRequest("invalid_audio"),
              }),
            );
          return { text };
        }),
      )
      .handle(
        "status",
        Effect.fn("environment.voice.status")(function* (args) {
          yield* guard(args.endpoint.identifier);
          return yield* speech.status.pipe(mapSpeechError);
        }),
      )
      .handle(
        "symonAsk",
        Effect.fn("environment.voice.symonAsk")(function* (args) {
          yield* guard(args.endpoint.name);
          const { requestId, text, threadId } = args.payload;
          if (threadId !== undefined) {
            if (Option.isNone(symonThreadWork))
              return yield* failEnvironmentInvalidRequest("invalid_command");
            return yield* symonThreadWork.value
              .answer({ requestId, threadId, text })
              .pipe(Effect.catch(() => failEnvironmentInvalidRequest("invalid_command")));
          }
          return yield* symon
            .ask(
              args.payload.requestId,
              args.payload.text,
              args.payload.attachments ?? [],
              args.payload.about,
            )
            .pipe(Effect.catch((error) => failEnvironmentInternal("internal_error", error)));
        }),
      )
      .handle(
        "symonMessages",
        Effect.fn("environment.voice.symonMessages")(function* (args) {
          yield* guard(args.endpoint.name);
          return yield* symon.sync(args.payload.after);
        }),
      )
      .handle(
        "symonAskBot",
        Effect.fn("environment.voice.symonAskBot")(function* (args) {
          yield* guard(args.endpoint.name);
          if (Option.isNone(bots)) return yield* failEnvironmentInvalidRequest("invalid_command");
          return yield* bots.value
            .askOnCall({
              handle: args.payload.handle,
              text: args.payload.request,
              timeoutMs: CALL_BOT_WAIT_MS,
            })
            .pipe(Effect.catch(() => failEnvironmentInvalidRequest("invalid_command")));
        }),
      )
      .handle(
        "symonQuick",
        Effect.fn("environment.voice.symonQuick")(function* (args) {
          yield* guard(args.endpoint.name);
          const { action, ...job } = args.payload;
          if (action === "plan") {
            // oxlint-disable-next-line effecttsgo/global-json-in-effect -- a plain object of one string.
            return yield* brain("plan", [], JSON.stringify({ query: job.query ?? "" })).pipe(
              Effect.timeout("5 seconds"),
              Effect.map((text) => ({ ok: true, text: String(text) })),
              Effect.orElseSucceed(() => ({
                ok: false,
                text: "The plan notes are not reachable right now.",
              })),
            );
          }
          if (Option.isNone(symonThreadWork)) {
            return { ok: false, text: "Threads are not reachable from this call." };
          }
          return yield* symonThreadWork.value.run({ action, ...job }).pipe(
            Effect.map((text) => ({ ok: true, text })),
            Effect.catchTags({
              JobRefused: (error) => Effect.succeed({ ok: false, text: error.message }),
            }),
          );
        }),
      )
      .handle(
        "symonPicture",
        Effect.fn("environment.voice.symonPicture")(function* (args) {
          yield* guard(args.endpoint.name);
          const picture = yield* symon.picture(args.payload.id);
          if (!picture) return yield* failEnvironmentNotFound("picture_not_found");
          return picture;
        }),
      )
      .handle(
        "symonLive",
        Effect.fn("environment.voice.symonLive")(function* (args) {
          yield* guard(args.endpoint.name);
          const { memory, roster, asked } = yield* callContext;
          return yield* openSymonLive(memory, cloud.openaiKey, roster, asked).pipe(
            Effect.catchTags({
              SymonLiveError: (error) =>
                error.reason === "no-account"
                  ? failEnvironmentInvalidRequest("speech_unavailable")
                  : failEnvironmentInternal("internal_error", error),
            }),
          );
        }),
      )
      .handle(
        "symonTalk",
        Effect.fn("environment.voice.symonTalk")(function* (args) {
          yield* guard(args.endpoint.name);
          const { callId, lines, locked } = args.payload;
          if (locked) {
            const call = lockedCall(lines);
            const { text, calls } = yield* symonTalk(call.system, call.tools, call.lines).pipe(
              Effect.catch((error) => failEnvironmentInternal("internal_error", error)),
            );
            return { text, calls: [], needsUnlock: calls.length > 0 };
          }
          let known = localCalls.get(callId);
          if (!known) {
            const { memory, roster, asked } = yield* callContext;
            known = localCall(memory, roster, asked);
            const oldest = localCalls.size >= LOCAL_CALLS_KEPT ? [...localCalls.keys()][0] : null;
            if (oldest) localCalls.delete(oldest);
            localCalls.set(callId, known);
          }
          return yield* symonTalk(known.system, known.tools, lines).pipe(
            Effect.catch((error) => failEnvironmentInternal("internal_error", error)),
          );
        }),
      )
      .handle(
        "symonCallLog",
        Effect.fn("environment.voice.symonCallLog")(function* (args) {
          yield* guard(args.endpoint.name);
          yield* symon.addCall(args.payload);
          // oxlint-disable-next-line effecttsgo/global-json-in-effect -- the payload was decoded and encodes back as it came.
          yield* brain("call-log", [], JSON.stringify(args.payload)).pipe(
            Effect.catch((error) => failEnvironmentInternal("internal_error", error)),
          );
        }),
      )
      .handle(
        "symonBriefing",
        Effect.fn("environment.voice.symonBriefing")(function* (args) {
          yield* guard(args.endpoint.name);
          return yield* symonBriefing().pipe(
            Effect.catch((error) => failEnvironmentInternal("internal_error", error)),
          );
        }),
      )
      .handle(
        "symonThreads",
        Effect.fn("environment.voice.symonThreads")(function* (args) {
          yield* guard(args.endpoint.name);
          return yield* symonThreads().pipe(
            Effect.catch((error) => failEnvironmentInternal("internal_error", error)),
          );
        }),
      )
      .handle(
        "prepareModel",
        Effect.fn("environment.voice.prepareModel")(function* (args) {
          yield* guard(args.endpoint.identifier);
          yield* speech.prepareModel.pipe(mapSpeechError);
        }),
      )
      .handle(
        "unloadModel",
        Effect.fn("environment.voice.unloadModel")(function* (args) {
          yield* guard(args.endpoint.identifier, AuthSettingsWriteScope);
          yield* speech.unloadModel().pipe(mapSpeechError);
        }),
      )
      .handle(
        "models",
        Effect.fn("environment.voice.models")(function* (args) {
          yield* guard(args.endpoint.identifier);
          return yield* speech
            .models(args.query.benchmarks === "1")
            .pipe(mapSpeechError, Effect.flatMap(withoutHostPaths));
        }),
      )
      .handle(
        "downloadModel",
        Effect.fn("environment.voice.downloadModel")(function* (args) {
          yield* guard(args.endpoint.identifier, AuthSettingsWriteScope);
          return yield* speech
            .downloadModel(args.payload.modelId)
            .pipe(mapSpeechError, Effect.flatMap(withoutHostPaths));
        }),
      )
      .handle(
        "selectModel",
        Effect.fn("environment.voice.selectModel")(function* (args) {
          yield* guard(args.endpoint.identifier, AuthSettingsWriteScope);
          return yield* speech
            .selectModel(args.payload.modelId)
            .pipe(mapSpeechError, Effect.flatMap(withoutHostPaths));
        }),
      )
      .handle(
        "cancelModelDownload",
        Effect.fn("environment.voice.cancelModelDownload")(function* (args) {
          yield* guard(args.endpoint.identifier, AuthSettingsWriteScope);
          return yield* speech
            .cancelDownload(args.payload.modelId)
            .pipe(mapSpeechError, Effect.flatMap(withoutHostPaths));
        }),
      )
      .handle(
        "removeModel",
        Effect.fn("environment.voice.removeModel")(function* (args) {
          yield* guard(args.endpoint.identifier, AuthSettingsWriteScope);
          return yield* speech
            .removeModel(args.payload.modelId)
            .pipe(mapSpeechError, Effect.flatMap(withoutHostPaths));
        }),
      )
      .handle(
        "linkModels",
        Effect.fn("environment.voice.linkModels")(function* (args) {
          yield* guard(args.endpoint.identifier, AuthSettingsWriteScope);
          // The request names a path on this machine and the result reveals what is there.
          yield* requireEnvironmentScope(AuthFilesystemReadScope);
          return yield* speech.linkModels(args.payload.path).pipe(mapSpeechError);
        }),
      )
      .handle(
        "updateAcceleration",
        Effect.fn("environment.voice.updateAcceleration")(function* (args) {
          yield* guard(args.endpoint.identifier, AuthSettingsWriteScope);
          return yield* speech.updateAcceleration(args.payload.acceleration).pipe(mapSpeechError);
        }),
      )
      .handle(
        "updateModelUnloadTimeout",
        Effect.fn("environment.voice.updateModelUnloadTimeout")(function* (args) {
          yield* guard(args.endpoint.identifier, AuthSettingsWriteScope);
          return yield* speech.updateModelUnloadTimeout(args.payload.timeout).pipe(mapSpeechError);
        }),
      )
      .handle(
        "transcribe",
        Effect.fn("environment.voice.transcribe")(function* (args) {
          yield* guard(args.endpoint.identifier);
          const decoded = parseAudio(args.payload);
          if (Option.isNone(decoded)) return yield* failEnvironmentInvalidRequest("invalid_audio");
          const { audio, encoding, options } = decoded.value;
          const text = yield* speech.transcribe(audio, options, encoding).pipe(mapSpeechError);
          return { text };
        }),
      )
      .handle(
        "postProcess",
        Effect.fn("environment.voice.postProcess")(function* (args) {
          yield* guard(args.endpoint.identifier);
          return yield* postProcessing
            .process(args.payload)
            .pipe(
              Effect.catch((error) =>
                failEnvironmentInternal(
                  "internal_error",
                  error,
                  isTextGenerationError(error.cause) ? error.cause.detail : undefined,
                ),
              ),
            );
        }),
      )
      .handle(
        "preparePostProcess",
        Effect.fn("environment.voice.preparePostProcess")(function* (args) {
          yield* guard(args.endpoint.identifier);
          return yield* postProcessing
            .prepare(args.payload)
            .pipe(Effect.catch((error) => failEnvironmentInternal("internal_error", error)));
        }),
      )
      .handle(
        "hearPostProcess",
        Effect.fn("environment.voice.hearPostProcess")(function* (args) {
          yield* guard(args.endpoint.identifier);
          return yield* postProcessing
            .hear(args.payload)
            .pipe(Effect.catch((error) => failEnvironmentInternal("internal_error", error)));
        }),
      )
      .handle(
        "discardPostProcess",
        Effect.fn("environment.voice.discardPostProcess")(function* (args) {
          yield* guard(args.endpoint.identifier);
          return yield* postProcessing
            .discard(args.payload)
            .pipe(Effect.catch((error) => failEnvironmentInternal("internal_error", error)));
        }),
      );
  }),
).pipe(Layer.provide(bodyLimit), Layer.provide(SpeechPostProcessing.layer));
