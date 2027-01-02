/**
 * oper8's "Choices made for you". An agent lists the taste calls it made in a run; the person can
 * switch one, which tells that chat's agent to redo it. After an idea by Thariq Shihipar
 * (https://x.com/trq212/status/2136923689232855137); no code was taken from it.
 */
import { CommandId, MessageId, ThreadId } from "@oper8/contracts/baseSchemas";
import {
  type O8ChoiceMade,
  O8ChoicesError,
  type O8ChoicesSwitchInput,
  type O8ChoicesThreadInput,
  type O8ChoicesView,
} from "@oper8/contracts/o8Choices";
import { randomUuidV4 } from "@oper8/provider-core/server/randomUuid";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import { o8ThreadInCharge } from "../o8/extensionApi.ts";
import { makeJsonStore } from "../o8/jsonStore.ts";
import { describe } from "../o8ReviewLoop/reviewLoopRules.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import {
  CHOICES_FILE,
  ChoiceState,
  problemWith,
  setOf,
  switched,
  switchMessage,
  viewOf,
  withSet,
} from "./choiceRules.ts";

export class ChoiceService extends Context.Service<
  ChoiceService,
  {
    readonly subscribe: (input: O8ChoicesThreadInput) => Stream.Stream<O8ChoicesView>;
    /** The agent's list for the run it is in. */
    readonly list: (input: {
      readonly threadId: ThreadId;
      readonly choices: ReadonlyArray<O8ChoiceMade>;
    }) => Effect.Effect<void, O8ChoicesError>;
    /** Switches choices, and tells the chat's agent in one message. */
    readonly switch: (input: O8ChoicesSwitchInput) => Effect.Effect<O8ChoicesView, O8ChoicesError>;
  }
>()("oper8/o8Choices/ChoiceService") {}

const refuse = (message: string) => new O8ChoicesError({ message });
const isRefusal = Schema.is(O8ChoicesError);
const asRefusal = (cause: unknown) => (isRefusal(cause) ? cause : refuse(describe(cause)));

const make = Effect.gen(function* () {
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const store = yield* makeJsonStore<ChoiceState, unknown>({
    stateDir,
    fileName: CHOICES_FILE,
    schema: ChoiceState,
    empty: { sets: [] },
  });
  const threads = yield* ThreadManagement.ThreadManagementService;

  const chatOf = Effect.fn("O8Choices.chatOf")(function* (threadId: ThreadId) {
    const shell = yield* threads.getThreadShell(threadId);
    return shell ?? (yield* refuse("This chat is no longer here."));
  });

  const list: ChoiceService["Service"]["list"] = Effect.fn("O8Choices.list")(function* ({
    threadId,
    choices,
  }) {
    const problem = problemWith(choices);
    if (problem !== null) return yield* refuse(problem);
    const { activeRunId } = yield* chatOf(threadId);
    if (activeRunId === null) return yield* refuse("This chat has no turn to show them under.");
    const at = DateTime.formatIso(yield* DateTime.now);
    yield* store.modify((state) =>
      Effect.succeed(withSet(state, { threadId, runId: activeRunId, at, choices })),
    );
  }, Effect.mapError(asRefusal));

  const switchChoices: ChoiceService["Service"]["switch"] = Effect.fn("O8Choices.switch")(
    function* ({ threadId, runId, switches }) {
      // The work may have gone on in a fresh chat, whose agent is the one to redo it.
      const { id: inCharge, projectId } = yield* chatOf(yield* o8ThreadInCharge(threadId));
      const key = `o8-choices:${yield* randomUuidV4}`;
      yield* store.modify((state) =>
        Effect.gen(function* () {
          const set = setOf(state, threadId, runId);
          const next = set === undefined ? null : switched(set, switches);
          if (set === undefined || next === null) {
            return yield* refuse("This list changed. Look at it again.");
          }
          // Told first: a choice must never show as switched when nobody was asked to redo it.
          yield* threads.sendToThread({
            projectId,
            threadId: inCharge,
            commandId: CommandId.make(`command:${key}`),
            messageId: MessageId.make(`message:${key}`),
            text: switchMessage(set, switches),
            attachments: [],
            mode: "auto",
            createdBy: "user",
            creationSource: "web",
          });
          return { sets: state.sets.map((one) => (one === set ? next : one)) };
        }),
      );
      return viewOf(yield* store.get, threadId);
    },
    Effect.mapError(asRefusal),
  );

  return ChoiceService.of({
    subscribe: ({ threadId }) =>
      store.changes.pipe(
        Stream.map((state) => viewOf(state, threadId)),
        Stream.changes,
      ),
    list,
    switch: switchChoices,
  });
});

export const layer = Layer.effect(ChoiceService, make);
