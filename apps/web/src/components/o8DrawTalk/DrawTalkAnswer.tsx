import { scopedThreadKey } from "@oper8/client-runtime/environment";
import type { ThreadStructure } from "@oper8/client-runtime/state/models";
import type { ScopedThreadRef } from "@oper8/contracts/environment";
import { useGT } from "gt-react";
import { useEffect, useEffectEvent, useState } from "react";
import { create } from "zustand";

import { type DraftId, useComposerDraftStore } from "../../composerDraftStore";
import { useClientSettings } from "../../hooks/useSettings";
import { readAloudController } from "../../speech/readAloud";
import { useAssistantMessageText, useThreadStructureValue } from "../../state/entities";
import { threadLinkOrigins } from "../chat/MarkdownThreadLink";
import { toastReadAloudError } from "../chat/ReadAloudButton";
import { isOnSymonCall } from "../symon/symonCall";

/** The message whose answer is to be read out: the chat it is in and what its pictures are called. */
export const useAwaitedAnswer = create<{
  readonly awaited: {
    readonly target: DraftId | ScopedThreadRef;
    readonly pictureName: string;
  } | null;
}>(() => ({ awaited: null }));

/** The finished answer to the message that carries these pictures. */
const answerTo = (pictureName: string) => (thread: ThreadStructure | null) => {
  const rows = thread?.visibleTurnItems ?? [];
  const asked = rows.findLast(
    ({ item }) =>
      item.type === "user_message" &&
      item.attachments.some(({ name }) => name.startsWith(pictureName)),
  );
  const run = thread?.runs.find(({ id }) => id === asked?.item.runId);
  if (!asked || run?.status !== "completed") return null;
  for (const { item } of rows.toReversed())
    if (item.type === "assistant_message" && item.runId === run.id && item.delivery !== "async")
      return item;
  return null;
};

export function DrawTalkAnswer() {
  const awaited = useAwaitedAnswer((state) => state.awaited);
  const target = awaited?.target ?? null;
  const promoted = useComposerDraftStore((store) =>
    typeof target === "string"
      ? (store.getDraftSession(target)?.promotedTo ?? store.getPromotedDraftRedirect(target))
      : null,
  );
  const thread = typeof target === "string" ? promoted : target;
  if (!awaited || !thread) return null;
  return (
    <AnswerReader key={awaited.pictureName} thread={thread} pictureName={awaited.pictureName} />
  );
}

function AnswerReader({
  thread,
  pictureName,
}: {
  readonly thread: ScopedThreadRef;
  readonly pictureName: string;
}) {
  const gt = useGT();
  const [select] = useState(() => answerTo(pictureName));
  const answer = useThreadStructureValue(thread, select);
  const text = useAssistantMessageText(thread, answer?.id);
  const settings = useClientSettings((value) => value.readAloud);
  const read = useEffectEvent((markdown: string) => {
    useAwaitedAnswer.setState({ awaited: null });
    if (settings.provider === "off" || isOnSymonCall()) return;
    const id = `${scopedThreadKey(thread)}:${answer?.messageId}`;
    void readAloudController
      .start(id, markdown, { ...settings, skipCodeBlocks: true }, undefined, false, undefined, {
        appOrigins: threadLinkOrigins(thread.environmentId),
      })
      .then(() => toastReadAloudError(id, gt`Could not read the answer aloud`));
    stopOnTouch(id);
  });
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- The answer arrives from the environment, not from anything done in this window.
  useEffect(() => {
    if (text) read(text);
  }, [text]);
  return null;
}

/** Any key or click quiets the voice, until it is done by itself. */
function stopOnTouch(id: string) {
  const reading = () => {
    const state = readAloudController.getSnapshot();
    return state.id === id && state.status !== "idle" && state.status !== "error";
  };
  const done = () => {
    window.removeEventListener("keydown", stop, true);
    window.removeEventListener("pointerdown", stop, true);
    unsubscribe();
  };
  const stop = () => {
    done();
    if (reading()) readAloudController.stop();
  };
  const unsubscribe = readAloudController.subscribe(() => {
    if (!reading()) done();
  });
  window.addEventListener("keydown", stop, true);
  window.addEventListener("pointerdown", stop, true);
}
