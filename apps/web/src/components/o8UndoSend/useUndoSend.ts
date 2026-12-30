import { useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@oper8/client-runtime/state/runtime";
import { thrownErrorMessage } from "@oper8/client-runtime/errors";
import type { ScopedThreadRef } from "@oper8/contracts/environment";
import { msg, useMessages } from "gt-react";
import { type KeyboardEvent, useState } from "react";

import type { ComposerHandleRef } from "../../composerHandleContext";
import { useComposerDraftStore } from "../../composerDraftStore";
import {
  dropUndoableSend,
  o8UndoSend,
  type UndoableSend,
  undoableSendAtom,
} from "../../state/o8UndoSend";
import { useAtomCommand } from "../../state/use-atom-command";
import { restoreComposerDraft } from "../chat/chatViewSend";
import { toastManager } from "../ui/toast";

/** Taking back the message this chat just sent, from its button or ⌘Z in the empty message box. */
export function useUndoSend(input: {
  readonly threadRef: ScopedThreadRef | null;
  readonly composerRef: ComposerHandleRef;
  readonly promptRef: { current: string };
}) {
  const m = useMessages();
  const offered = useAtomValue(undoableSendAtom);
  const undo = useAtomCommand(o8UndoSend.undo, { label: "undo send", reportFailure: false });
  const [takingBack, setTakingBack] = useState(false);
  const { threadRef, composerRef, promptRef } = input;
  const send =
    offered !== null &&
    offered.threadRef.threadId === threadRef?.threadId &&
    offered.threadRef.environmentId === threadRef.environmentId
      ? offered
      : null;

  const giveBack = async ({
    threadRef,
    startsChat,
    delivered,
    snapshot,
    messageId,
  }: UndoableSend) => {
    const { environmentId, threadId } = threadRef;
    if (startsChat && !(await delivered)) return;
    restoreComposerDraft(threadRef, snapshot);
    const prompt = useComposerDraftStore.getState().getComposerDraft(threadRef)?.prompt ?? "";
    promptRef.current = prompt;
    composerRef.current?.resetCursorState({ prompt, cursor: prompt.length });
    requestAnimationFrame(() => composerRef.current?.focusAtEnd());
    if (!(await delivered)) return;
    const result = await undo({ environmentId, input: { threadId, messageId } });
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: m(msg("Couldn't take the message back")),
        description: thrownErrorMessage(squashAtomCommandFailure(result), m) ?? undefined,
      });
    } else if (!result.value.removed) {
      toastManager.add({
        type: "info",
        title: m(msg("The agent stopped")),
        description: m(msg("It had already read the message, so the message stays in the chat.")),
      });
    }
  };
  const takeBack = () => {
    if (send === null) return;
    dropUndoableSend(send);
    setTakingBack(true);
    void giveBack(send).finally(() => setTakingBack(false));
  };

  return {
    messageId: send?.messageId ?? null,
    takingBack,
    takeBack,
    onKeyDownCapture: (event: KeyboardEvent) => {
      if (
        send === null ||
        promptRef.current !== "" ||
        event.key.toLowerCase() !== "z" ||
        !(event.metaKey || event.ctrlKey) ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      takeBack();
    },
  };
}
