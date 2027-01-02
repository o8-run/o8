import { O8_UNDO_SEND_WS_METHODS } from "@oper8/contracts/o8UndoSend";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { createEnvironmentRpcCommand } from "./runtime.ts";

/** How long a message can be taken back with one press; old oper8's 4.5 seconds, rounded up. */
const UNDO_SEND_MS = 5_000;

export function createO8UndoSendAtoms<R, E>(runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>) {
  return {
    undo: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:o8-undo-send:undo",
      tag: O8_UNDO_SEND_WS_METHODS.undo,
    }),
  };
}

/** The message that went out a moment ago, while it can still be taken back. One at a time. */
export function makeUndoSendOffer<Send>(registry: AtomRegistry.AtomRegistry, label: string) {
  const offeredAtom = Atom.make<Send | null>(null).pipe(Atom.keepAlive, Atom.withLabel(label));
  const drop = (send: Send): void => {
    if (registry.get(offeredAtom) === send) registry.set(offeredAtom, null);
  };
  return {
    offeredAtom,
    drop,
    offer: (send: Send, onOver?: () => void): void => {
      registry.set(offeredAtom, send);
      // oxlint-disable-next-line effecttsgo/global-timers -- Clients call this outside an Effect runtime.
      setTimeout(() => {
        drop(send);
        onOver?.();
      }, UNDO_SEND_MS);
    },
  };
}
