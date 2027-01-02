import { O8_SYMON_WS_METHODS, type O8SymonState } from "@oper8/contracts/o8Symon";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

/** Where Symon stands, live per environment, with the commands that mark him read and pick his voice. */
export function createO8SymonAtoms<R, E>(runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>) {
  return {
    live: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:o8-symon:live",
      tag: O8_SYMON_WS_METHODS.subscribe,
    }),
    markRead: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:o8-symon:mark-read",
      tag: O8_SYMON_WS_METHODS.markRead,
    }),
    setVoice: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:o8-symon:set-voice",
      tag: O8_SYMON_WS_METHODS.setVoice,
    }),
  };
}

/** A read this long after the last one covers a push that was lost. */
const PUSHED_READ_MS = 15_000;
/** A computer that does not push Symon's state yet is asked this often. */
const UNPUSHED_READ_MS = 2_500;

/**
 * Says when Symon's conversation has something new to read, from his pushed state. Each `next`
 * resolves once per change; what it announced is there to read by then.
 */
export function createO8SymonWatch<E>(
  registry: AtomRegistry.AtomRegistry,
  live: Atom.Atom<AsyncResult.AsyncResult<O8SymonState, E>>,
) {
  const latest = () => AsyncResult.getOrElse(registry.get(live), () => null)?.latestSeq ?? null;
  let known = latest();
  return {
    next: () =>
      new Promise<void>((resolve) => {
        let done = false;
        let stop = () => {};
        const settle = () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          stop();
          known = latest();
          resolve();
        };
        // oxlint-disable-next-line effecttsgo/global-timers -- Clients call this outside an Effect runtime.
        const timer = setTimeout(settle, latest() === null ? UNPUSHED_READ_MS : PUSHED_READ_MS);
        stop = registry.subscribe(live, () => {
          if (latest() !== known) settle();
        });
        if (latest() !== known) settle();
      }),
  };
}
