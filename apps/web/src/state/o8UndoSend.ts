import { createO8UndoSendAtoms, makeUndoSendOffer } from "@oper8/client-runtime/state/o8-undo-send";
import type { MessageId } from "@oper8/contracts/baseSchemas";
import type { ScopedThreadRef } from "@oper8/contracts/environment";

import type { ComposerSendSnapshot } from "../components/ChatView.logic";
import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { serverEnvironment } from "./server";

export const o8UndoSend = createO8UndoSendAtoms(connectionAtomRuntime);

export interface UndoableSend {
  readonly threadRef: ScopedThreadRef;
  readonly messageId: MessageId;
  readonly snapshot: ComposerSendSnapshot;
  /** Its chat only starts to exist with this message, so the text has to wait for it. */
  readonly startsChat: boolean;
  /** Whether it reached the server. A send that fails puts its own text back. */
  readonly delivered: Promise<boolean>;
}

const lastSend = makeUndoSendOffer<UndoableSend>(appAtomRegistry, "web:undoable-send");
export const undoableSendAtom = lastSend.offeredAtom;
export const dropUndoableSend = lastSend.drop;

/** Offers to take the message back for a few seconds. Returns how the send reports its end. */
export function offerUndoSend(send: Omit<UndoableSend, "delivered">): (sent: boolean) => void {
  const config = appAtomRegistry.get(
    serverEnvironment.configValueAtom(send.threadRef.environmentId),
  );
  if (config?.environment.capabilities.o8UndoSend !== true) return () => {};
  let report!: (sent: boolean) => void;
  const delivered = new Promise<boolean>((resolve) => {
    report = resolve;
  });
  const offered: UndoableSend = { ...send, delivered };
  lastSend.offer(offered);
  return (sent) => {
    report(sent);
    if (!sent) dropUndoableSend(offered);
  };
}
