import type { ScopedThreadRef } from "@oper8/contracts/environment";

import { scopedThreadKey } from "./environment/scoped.ts";
import type { createReadAloudController } from "./readAloud.ts";

/**
 * Reading aloud goes on when its chat leaves the screen, so players need to know that it did and
 * which chat to go back to. Chats say when they are on screen: a message's id starts with its
 * chat's key, but both contain colons, so the chat cannot be read out of the id.
 */
export function createO8ReadAloudChats(
  controller: Pick<ReturnType<typeof createReadAloudController>, "getSnapshot" | "subscribe">,
) {
  const chats = new Map<string, { readonly ref: ScopedThreadRef; onScreen: number }>();
  const players = { onScreen: 0 };
  const listeners = new Set<() => void>();
  const enter = (place: { onScreen: number }) => {
    const move = (by: 1 | -1) => {
      place.onScreen += by;
      for (const listener of listeners) listener();
    };
    move(1);
    let entered = true;
    return () => {
      if (entered) move(-1);
      entered = false;
    };
  };
  const getAway = (): ScopedThreadRef | null => {
    const { id, status } = controller.getSnapshot();
    if (id === null || status === "idle" || status === "error") return null;
    let read: { readonly key: string; readonly ref: ScopedThreadRef | null } | null = null;
    for (const [key, { ref, onScreen }] of chats)
      if (id.startsWith(`${key}:`) && key.length > (read?.key.length ?? 0))
        read = { key, ref: onScreen === 0 ? ref : null };
    return read?.ref ?? null;
  };
  return {
    /** `ref`'s chat is on screen until the returned function is called. */
    showChat(ref: ScopedThreadRef) {
      const key = scopedThreadKey(ref);
      const chat = chats.get(key) ?? { ref, onScreen: 0 };
      chats.set(key, chat);
      return enter(chat);
    },
    /** A chat's own player has its place on screen until the returned function is called. */
    showPlayer: () => enter(players),
    /** The chat being read while it is not on screen, or null. */
    getAway,
    /** As `getAway`, but null while the player of another chat on screen can stand in. */
    getUnattended: () => (players.onScreen === 0 ? getAway() : null),
    subscribe(listener: () => void) {
      listeners.add(listener);
      const stop = controller.subscribe(listener);
      return () => {
        listeners.delete(listener);
        stop();
      };
    },
  };
}
