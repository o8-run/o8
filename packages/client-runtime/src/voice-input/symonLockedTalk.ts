import type { EnvironmentSymonTalkLine, EnvironmentSymonTalkResult } from "@oper8/contracts/speech";

const LOOK_MS = 1000;
const UNLOCKED = "They unlocked the phone, so it is them. Do what they asked for.";

type TalkResult = typeof EnvironmentSymonTalkResult.Type;

/**
 * Lets a call go on while the phone is locked, without anything private, until it was unlocked once.
 * After that it stays open for the rest of the call, so the phone can go back in a pocket.
 */
export function createSymonLockedTalk(options: {
  readonly isUnlocked: () => Promise<boolean>;
  readonly talk: (
    lines: ReadonlyArray<EnvironmentSymonTalkLine>,
    locked: boolean,
  ) => Promise<TalkResult>;
  /** What he says when he has no words of his own for it. */
  readonly unlockFirst: string;
  /** They unlocked it after he asked them to; `note` tells him so. */
  readonly onUnlocked: (note: string) => void;
}) {
  let wasUnlocked = false;
  let timer: ReturnType<typeof setInterval> | undefined;
  const look = async () => {
    wasUnlocked ||= await options.isUnlocked().catch(() => false);
    return wasUnlocked;
  };
  const stop = () => {
    clearInterval(timer);
    timer = undefined;
  };
  const wait = () => {
    // oxlint-disable-next-line effecttsgo/global-timers -- Clients run a call outside an Effect runtime.
    timer ??= setInterval(() => {
      void look().then((isUnlocked) => {
        if (!isUnlocked || !timer) return;
        stop();
        options.onUnlocked(UNLOCKED);
      });
    }, LOOK_MS);
  };
  return {
    talk: async (lines: ReadonlyArray<EnvironmentSymonTalkLine>): Promise<TalkResult> => {
      if (await look()) {
        stop();
        return options.talk(lines, false);
      }
      const { text, needsUnlock } = await options.talk(lines, true);
      if (needsUnlock === false) return { text, calls: [] };
      wait();
      // An older server answers as if the phone were open, so nothing of that is said.
      return { text: (needsUnlock && text) || options.unlockFirst, calls: [] };
    },
    close: stop,
  };
}
