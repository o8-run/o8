import { type RunId, ThreadId } from "@oper8/contracts/baseSchemas";
import {
  type O8ChoiceMade,
  O8ChoiceSet,
  type O8ChoicesView,
  type O8ChoiceSwitch,
} from "@oper8/contracts/o8Choices";
import * as Schema from "effect/Schema";

/** Where the choices are kept, in the state folder. */
export const CHOICES_FILE = "o8-choices.json";

const SavedSet = Schema.Struct({ threadId: ThreadId, ...O8ChoiceSet.fields });
type SavedSet = typeof SavedSet.Type;

export const ChoiceState = Schema.Struct({ sets: Schema.Array(SavedSet) });
export type ChoiceState = typeof ChoiceState.Type;

const KEPT = 600;

export const viewOf = (state: ChoiceState, threadId: ThreadId): O8ChoicesView => ({
  sets: state.sets
    .filter((set) => set.threadId === threadId)
    .map(({ threadId: _threadId, ...set }) => set),
});

export const setOf = (state: ChoiceState, threadId: ThreadId, runId: RunId): SavedSet | undefined =>
  state.sets.find((set) => set.threadId === threadId && set.runId === runId);

/** One list per run: writing it again replaces it. The oldest lists go once there are many. */
export const withSet = (
  state: ChoiceState,
  input: {
    readonly threadId: ThreadId;
    readonly runId: RunId;
    readonly at: string;
    readonly choices: ReadonlyArray<O8ChoiceMade>;
  },
): ChoiceState => {
  const { threadId, runId, at } = input;
  const others = state.sets.filter((set) => set !== setOf(state, threadId, runId));
  const choices = input.choices.map((choice) => ({ ...choice, now: choice.picked }));
  return {
    sets: [...others, ...(choices.length === 0 ? [] : [{ threadId, runId, at, choices }])].slice(
      -KEPT,
    ),
  };
};

/** Why a list can't be shown: a choice named twice, or the same option twice in one. */
export const problemWith = (choices: ReadonlyArray<O8ChoiceMade>): string | null => {
  if (new Set(choices.map(({ title }) => title)).size !== choices.length) {
    return "Two choices have the same title.";
  }
  const same = choices.find(
    ({ picked, others }) => new Set([picked, ...others]).size !== others.length + 1,
  );
  return same === undefined ? null : `"${same.title}" lists the same option twice.`;
};

/** The set with these choices switched, or null when one of them is no longer on it. */
export const switched = (
  set: SavedSet,
  switches: ReadonlyArray<O8ChoiceSwitch>,
): SavedSet | null => {
  const to = new Map(switches.map((one) => [one.title, one.to]));
  const known = switches.every(({ title, to: option }) =>
    set.choices.some(
      (choice) =>
        choice.title === title && (choice.picked === option || choice.others.includes(option)),
    ),
  );
  return known
    ? {
        ...set,
        choices: set.choices.map((choice) => ({
          ...choice,
          now: to.get(choice.title) ?? choice.now,
        })),
      }
    : null;
};

/** What the chat's agent is told, as the person's own message. */
export const switchMessage = (set: SavedSet, switches: ReadonlyArray<O8ChoiceSwitch>): string =>
  switches
    .map(({ title, to }) => {
      const now = set.choices.find((choice) => choice.title === title)?.now;
      return `${title}: "${to}", not "${now}".`;
    })
    .join("\n");
