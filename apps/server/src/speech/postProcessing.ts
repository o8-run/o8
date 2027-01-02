import {
  DEFAULT_SPEECH_POST_PROCESSING_PROMPT,
  type EnvironmentSpeechPostProcessingRequest,
} from "@oper8/contracts/speech";
import { TextGenerationError } from "@oper8/contracts/git";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import { resolveSpeechPostProcessingModelSelection } from "@oper8/shared/serverSettings";

import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import {
  buildTranscriptionPostProcessingInstructions,
  buildTranscriptionPostProcessingPrompt,
} from "../textGeneration/TranscriptionPostProcessing.ts";
import { applySpeechAliases } from "./customWords.ts";
import { SpeechOperationError } from "./SpeechService.ts";

type PostProcessingOptions = EnvironmentSpeechPostProcessingRequest["options"];
type PostProcessingDraft = EnvironmentSpeechPostProcessingRequest["draft"];

type PreparedPolisher = {
  readonly ask: (text: string) => Effect.Effect<string, TextGenerationError>;
};

type PreparedSlot = {
  id: string;
  scope: Scope.Closeable;
  polisher: PreparedPolisher;
  raw: string;
  polished: Array<Fiber.Fiber<string, TextGenerationError>>;
  lastUsed: number;
};

export class SpeechPostProcessing extends Context.Service<
  SpeechPostProcessing,
  {
    readonly prepare: (input: {
      readonly id: string;
      readonly draft: PostProcessingDraft;
      readonly options: PostProcessingOptions;
    }) => Effect.Effect<{ readonly isReady: boolean }, SpeechOperationError>;
    readonly hear: (input: {
      readonly id: string;
      readonly committed: string;
    }) => Effect.Effect<void, SpeechOperationError>;
    readonly discard: (input: { readonly id: string }) => Effect.Effect<void, SpeechOperationError>;
    readonly process: (
      input: EnvironmentSpeechPostProcessingRequest,
    ) => Effect.Effect<{ readonly text: string }, SpeechOperationError>;
  }
>()("oper8/speech/postProcessing/SpeechPostProcessing") {}

const PIECE_WORDS = 40;
const PREPARED_UNUSED_MS = 5 * 60_000;
const PIECE_INSTRUCTIONS =
  "Each message is one transcript, or the next part of one. It was cut where the speaker paused, so a full stop and a capital letter can stand in the middle of a sentence: join those parts again. Keep every other word exactly as spoken, including slang and swearing. Do not shorten, summarize, reword or answer it. Reply with the cleaned transcript only, no comment before or after it.";

const wordCount = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;

/** A summary is far shorter than what was said, and an answer or a comment is longer. */
const isSameSpeech = (said: string, cleaned: string) => {
  const before = wordCount(said);
  const after = wordCount(cleaned);
  return (before < 10 || after >= before * 0.6) && after <= before * 1.3 + 5;
};

/** Words nobody ends a sentence with: the full stop after one only marks a pause. */
const GOES_ON =
  /\b(?:a|ah|an|and|because|but|er|hm|i|if|in|is|it|like|my|of|on|or|so|that|the|to|uh|um|when|which|with|your)[,\s]*$/i;

const nextCommittedPiece = (rest: string) => {
  let end = -1;
  for (const match of rest.matchAll(/[.?!](?=\s|$)/g)) {
    if (!GOES_ON.test(rest.slice(0, match.index))) end = match.index + 1;
  }
  if (end < 0) return undefined;
  const consumed = rest.slice(0, end);
  if (wordCount(consumed) < PIECE_WORDS) return undefined;
  const text = consumed.trim();
  return text.length > 0 ? { consumed, text } : undefined;
};

const make = Effect.gen(function* () {
  const settingsService = yield* ServerSettings.ServerSettingsService;
  const fileSystem = yield* FileSystem.FileSystem;
  const textGeneration = yield* TextGeneration.TextGeneration;
  const providerRegistry = yield* ProviderRegistry.ProviderRegistry;
  const serviceScope = yield* Effect.scope;
  let slot: PreparedSlot | undefined;
  // A piece and its words are added together, so finishing never sees only one of them.
  const oneStep = yield* Semaphore.make(1);

  const closeSlot = Effect.fn("SpeechPostProcessing.closeSlot")(function* (id?: string) {
    const current = slot;
    if (current === undefined || (id !== undefined && current.id !== id)) return;
    slot = undefined;
    yield* Scope.close(current.scope, Exit.void);
  });
  yield* Effect.addFinalizer(() => closeSlot());

  const readConfiguration = Effect.fn("SpeechPostProcessing.readConfiguration")(function* (
    options: PostProcessingOptions,
  ) {
    const settings = yield* settingsService.getSettings;
    const providers = yield* providerRegistry.getProviders;
    const { mode, customInstructions } = options.speechPostProcessingPrompt;
    return {
      instructions:
        (mode === "custom" ? customInstructions.trim() : "") ||
        DEFAULT_SPEECH_POST_PROCESSING_PROMPT,
      modelSelection: resolveSpeechPostProcessingModelSelection(settings, providers),
    };
  });

  return SpeechPostProcessing.of({
    prepare: Effect.fn("SpeechPostProcessing.prepare")(
      function* ({ id, draft, options }) {
        yield* closeSlot();
        const { instructions, modelSelection } = yield* readConfiguration(options);
        const scope = yield* Scope.make();
        const openPolisher = textGeneration.openTranscriptionPolisher;
        const opened =
          openPolisher === undefined
            ? Result.fail(
                new TextGenerationError({
                  operation: "generateTranscriptionPostProcessing",
                  detail: "This provider cannot polish transcript pieces while recording.",
                }),
              )
            : yield* Effect.result(
                Effect.gen(function* () {
                  // Providers run in a working directory; cleanup must not read a checkout.
                  const cwd = yield* fileSystem.makeTempDirectoryScoped({
                    prefix: "oper8-voice-cleanup-",
                  });
                  return yield* openPolisher({
                    cwd,
                    instructions: `${buildTranscriptionPostProcessingInstructions(
                      instructions,
                      draft,
                      options.speechCorrectionWord,
                      options.speechCustomWords.map(({ term }) => term),
                    )}\n\n${PIECE_INSTRUCTIONS}`,
                    modelSelection,
                  });
                }).pipe(
                  Effect.provideService(Scope.Scope, scope),
                  Effect.onInterrupt(() => Scope.close(scope, Exit.void)),
                ),
              );
        if (!Result.isSuccess(opened)) {
          yield* Scope.close(scope, Exit.void);
          return { isReady: false };
        }

        const useWordGuard = options.speechPostProcessingPrompt.mode === "default";
        const lastUsed = yield* Clock.currentTimeMillis;
        const earlier = slot;
        slot = {
          id,
          scope,
          polisher: {
            ask: (text) =>
              opened.success.ask(text).pipe(
                Effect.map((answer) => {
                  const cleaned = answer.trim();
                  return useWordGuard && !isSameSpeech(text, cleaned) ? text : cleaned;
                }),
              ),
          },
          raw: "",
          polished: [],
          lastUsed,
        };
        // Another recording may have got ready while this helper was opening.
        if (earlier !== undefined) yield* Scope.close(earlier.scope, Exit.void);
        yield* Effect.gen(function* () {
          for (;;) {
            const current = slot;
            if (current?.id !== id || current.scope !== scope) return;
            const remaining =
              PREPARED_UNUSED_MS - ((yield* Clock.currentTimeMillis) - current.lastUsed);
            if (remaining <= 0) {
              yield* closeSlot(id);
              return;
            }
            yield* Effect.sleep(remaining);
          }
        }).pipe(Effect.forkIn(serviceScope));
        return { isReady: true };
      },
      Effect.mapError((cause) => new SpeechOperationError({ operation: "post-processing", cause })),
    ),

    hear: Effect.fn("SpeechPostProcessing.hear")(
      function* ({ id, committed }) {
        const current = slot;
        if (current === undefined || current.id !== id || !committed.startsWith(current.raw)) {
          return;
        }
        const piece = nextCommittedPiece(committed.slice(current.raw.length));
        if (piece === undefined) return;
        current.lastUsed = yield* Clock.currentTimeMillis;
        current.raw += piece.consumed;
        const fiber = yield* current.polisher.ask(piece.text).pipe(Effect.forkIn(current.scope));
        current.polished.push(fiber);
      },
      oneStep.withPermits(1),
      Effect.mapError((cause) => new SpeechOperationError({ operation: "post-processing", cause })),
    ),

    discard: Effect.fn("SpeechPostProcessing.discard")(
      function* ({ id }) {
        yield* closeSlot(id);
      },
      Effect.mapError((cause) => new SpeechOperationError({ operation: "post-processing", cause })),
    ),

    process: Effect.fn("SpeechPostProcessing.process")(
      function* (input) {
        if (input.transcript.trim().length === 0) return { text: input.transcript };
        const { instructions, modelSelection } = yield* readConfiguration(input.options);
        const cold = Effect.gen(function* () {
          // Providers run in a working directory; cleanup must not read a checkout.
          const cwd = yield* fileSystem.makeTempDirectoryScoped({ prefix: "oper8-voice-cleanup-" });
          const generated = yield* textGeneration.generateTranscriptionPostProcessing({
            cwd,
            prompt: buildTranscriptionPostProcessingPrompt(
              instructions,
              input.transcript,
              input.draft,
              input.options.speechCorrectionWord,
              input.options.speechCustomWords.map(({ term }) => term),
            ),
            modelSelection,
          });
          const text = generated.transcription.trim();
          return {
            text:
              text.length > 0
                ? applySpeechAliases(text, input.options.speechCustomWords)
                : input.transcript,
          };
        });

        const prepared = yield* oneStep.withPermits(1)(
          Effect.sync(() => {
            if (slot === undefined || slot.id !== input.preparedId) return undefined;
            const taken = slot;
            slot = undefined;
            return taken;
          }),
        );
        if (prepared !== undefined) {
          const finishPrepared = Effect.gen(function* () {
            const correctionCue = input.options.speechCorrectionWord?.trim() ?? "";
            const corrected =
              correctionCue.length > 0 &&
              input.transcript.toLowerCase().includes(correctionCue.toLowerCase());
            let polished = "";
            const pieces = yield* Effect.forEach(prepared.polished, (fiber) => Fiber.join(fiber), {
              concurrency: 1,
            });
            if (!corrected && input.transcript.startsWith(prepared.raw)) {
              const rest = input.transcript.slice(prepared.raw.length).trim();
              const restAnswer = rest.length > 0 ? yield* prepared.polisher.ask(rest) : "";
              polished = [...pieces, ...(restAnswer.length > 0 ? [restAnswer] : [])]
                .map((part) => part.trim())
                .filter((part) => part.length > 0)
                .join(" ");
            } else {
              polished = yield* prepared.polisher.ask(input.transcript);
            }
            const text = polished.trim();
            return {
              text:
                text.length > 0
                  ? applySpeechAliases(text, input.options.speechCustomWords)
                  : input.transcript,
            };
          }).pipe(Effect.ensuring(Scope.close(prepared.scope, Exit.void)));
          const finished = yield* Effect.result(finishPrepared);
          if (Result.isSuccess(finished)) return finished.success;
        }
        return yield* cold;
      },
      Effect.scoped,
      Effect.mapError((cause) => new SpeechOperationError({ operation: "post-processing", cause })),
    ),
  });
});

export const layer = Layer.effect(SpeechPostProcessing, make);
