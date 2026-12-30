/**
 * oper8's "Choices made for you": the taste calls an agent made without asking, shown under its
 * answer with what else it considered, so the person can switch one. After an idea by Thariq
 * Shihipar (https://x.com/trq212/status/2136923689232855137); no code was taken from it.
 */
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";

import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  EnvironmentAuthorizationError,
} from "./auth.ts";
import { IsoDateTime, RunId, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";

const line = (max: number) => TrimmedNonEmptyString.check(Schema.isMaxLength(max));

/** What the agent writes for one choice. */
export const O8ChoiceMade = Schema.Struct({
  title: line(80),
  picked: line(60),
  others: Schema.Array(line(60)).check(Schema.isMinLength(1), Schema.isMaxLength(3)),
  why: Schema.NullOr(line(160)),
});
export type O8ChoiceMade = typeof O8ChoiceMade.Type;

export const O8Choice = Schema.Struct({
  ...O8ChoiceMade.fields,
  /** What holds now: the agent's pick, or what the person switched it to. */
  now: TrimmedNonEmptyString,
});
export type O8Choice = typeof O8Choice.Type;

/** The choices made in one run, shown under the answer that ended it. */
export const O8ChoiceSet = Schema.Struct({
  runId: RunId,
  at: IsoDateTime,
  choices: Schema.Array(O8Choice),
});
export type O8ChoiceSet = typeof O8ChoiceSet.Type;

export class O8ChoicesError extends Schema.TaggedError<O8ChoicesError>()("O8ChoicesError", {
  message: Schema.String,
}) {}

export const O8_CHOICES_WS_METHODS = {
  subscribe: "o8Choices.subscribe",
  switch: "o8Choices.switch",
} as const;

export const O8ChoicesThreadInput = Schema.Struct({ threadId: ThreadId });
export type O8ChoicesThreadInput = typeof O8ChoicesThreadInput.Type;

export const O8ChoiceSwitch = Schema.Struct({
  title: TrimmedNonEmptyString,
  to: TrimmedNonEmptyString,
});
export type O8ChoiceSwitch = typeof O8ChoiceSwitch.Type;

export const O8ChoicesSwitchInput = Schema.Struct({
  threadId: ThreadId,
  runId: RunId,
  switches: Schema.Array(O8ChoiceSwitch).check(Schema.isMinLength(1), Schema.isMaxLength(10)),
});
export type O8ChoicesSwitchInput = typeof O8ChoicesSwitchInput.Type;

export const O8ChoicesView = Schema.Struct({ sets: Schema.Array(O8ChoiceSet) });
export type O8ChoicesView = typeof O8ChoicesView.Type;

const RpcError = Schema.Union([O8ChoicesError, EnvironmentAuthorizationError]);

export const O8ChoicesRpcs = [
  Rpc.make(O8_CHOICES_WS_METHODS.subscribe, {
    payload: O8ChoicesThreadInput,
    success: O8ChoicesView,
    error: RpcError,
    stream: true,
  }),
  /** Tells the chat's agent to redo these the other way. */
  Rpc.make(O8_CHOICES_WS_METHODS.switch, {
    payload: O8ChoicesSwitchInput,
    success: O8ChoicesView,
    error: RpcError,
  }),
] as const;

/** Clients check these before offering the action; the server checks every request. */
export const O8_CHOICES_CLIENT_GUARDED_RPC_SCOPES = {
  [O8_CHOICES_WS_METHODS.switch]: AuthOrchestrationOperateScope,
} as const;

export const O8_CHOICES_RPC_SCOPES = {
  ...O8_CHOICES_CLIENT_GUARDED_RPC_SCOPES,
  [O8_CHOICES_WS_METHODS.subscribe]: AuthOrchestrationReadScope,
} as const;
