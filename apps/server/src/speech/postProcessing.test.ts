import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Semaphore from "effect/Semaphore";
import { expect } from "vite-plus/test";

import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import * as SpeechPostProcessing from "./postProcessing.ts";

const draft = { text: "", selection: { start: 0, end: 0 } };
const options = {
  speechCustomWords: [],
  speechPostProcessingPrompt: { mode: "default" as const, customInstructions: "" },
};
const piece = Array.from({ length: 45 }, (_, index) => `word${index}`).join(" ");

const world = {
  asks: [] as string[],
  coldPrompts: [] as string[],
};
const notHere = () => Effect.die("Only dictation is polished here.");
const unused = {
  generateCommitMessage: notHere,
  generatePrContent: notHere,
  generateBranchName: notHere,
  generateReviewGuide: notHere,
  generateThreadTitle: notHere,
};
const askLock = Semaphore.makeUnsafe(1);

const layer = SpeechPostProcessing.layer.pipe(
  Layer.provide(
    Layer.mergeAll(
      ServerSettings.layerTest(),
      Layer.effect(
        ProviderRegistry.ProviderRegistry,
        Effect.map(ProviderRegistry.ProviderRegistry, (empty) =>
          ProviderRegistry.ProviderRegistry.of({ ...empty, getProviders: Effect.succeed([]) }),
        ),
      ).pipe(Layer.provide(ProviderRegistry.layerEmpty)),
      Layer.succeed(TextGeneration.TextGeneration, {
        ...unused,
        openTranscriptionPolisher: () =>
          Effect.succeed({
            ask: (text: string) =>
              askLock.withPermits(1)(
                Effect.sync(() => {
                  world.asks.push(text);
                  return `[${text}]`;
                }),
              ),
          }),
        generateTranscriptionPostProcessing: ({ prompt }) =>
          Effect.sync(() => {
            world.coldPrompts.push(prompt);
            return { transcription: "cold" };
          }),
      }),
    ),
  ),
  Layer.provideMerge(NodeServices.layer),
);

it.layer(layer)("SpeechPostProcessing", (it) => {
  it.effect("joins prepared pieces once and polishes a mismatched transcript whole", () =>
    Effect.gen(function* () {
      const postProcessing = yield* SpeechPostProcessing.SpeechPostProcessing;
      world.asks.length = 0;
      world.coldPrompts.length = 0;

      const prepared = yield* postProcessing.prepare({ id: "first", draft, options });
      expect(prepared.isReady).toBe(true);
      // A full stop after "and" is only a pause.
      yield* postProcessing.hear({ id: "first", committed: `${piece} and.` });
      expect(world.asks).toEqual([]);
      yield* postProcessing.hear({ id: "first", committed: `${piece}.` });
      const finished = yield* postProcessing.process({
        transcript: `${piece}. tail words`,
        draft,
        options,
        preparedId: "first",
      });

      expect(world.asks).toEqual([`${piece}.`, "tail words"]);
      expect(finished.text).toBe(`[${piece}.] [tail words]`);

      const reprepared = yield* postProcessing.prepare({ id: "second", draft, options });
      expect(reprepared.isReady).toBe(true);
      yield* postProcessing.hear({ id: "second", committed: `${piece}.` });
      const mismatched = yield* postProcessing.process({
        transcript: "the final transcript changed",
        draft,
        options,
        preparedId: "second",
      });

      expect(world.asks.at(-1)).toBe("the final transcript changed");
      expect(mismatched.text).toBe("[the final transcript changed]");
      expect(world.coldPrompts).toEqual([]);
    }),
  );
});
