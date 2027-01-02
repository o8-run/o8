import { errorDisplayMessage } from "@oper8/client-runtime/errors";
import { o8BotChatIds } from "@oper8/client-runtime/state/o8-bot-page";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@oper8/client-runtime/state/runtime";
import type { ScopedThreadRef } from "@oper8/contracts/environment";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { msg, useMessages } from "gt-react";

import { appAtomRegistry } from "../../rpc/atomRegistry";
import { readThreadShell } from "../../state/entities";
import { o8Bots } from "../../state/o8Bots";
import { useAtomCommand } from "../../state/use-atom-command";
import { toastManager } from "../ui/toast";
import { useOpenBotPage } from "./useBots";

/** False until the thread's computer has said which bots it has, so one without bots offers none. */
export function canTurnThreadIntoBot({ environmentId, threadId }: ScopedThreadRef): boolean {
  const thread = readThreadShell({ environmentId, threadId });
  if (!thread || thread.lineage.sideChat) return false;
  const bots = AsyncResult.getOrElse(
    appAtomRegistry.get(o8Bots.live({ environmentId, input: {} })),
    () => null,
  );
  return bots !== null && !o8BotChatIds(bots).has(threadId);
}

/** The chat becomes the bot with all it knows, and its page opens, where it can be changed. */
export function useTurnThreadIntoBot() {
  const m = useMessages();
  const create = useAtomCommand(o8Bots.create, { reportFailure: false });
  const openPage = useOpenBotPage();
  return async ({ environmentId, threadId }: ScopedThreadRef) => {
    const thread = readThreadShell({ environmentId, threadId });
    if (!thread) return;
    const result = await create({
      environmentId,
      input: {
        name: thread.title.trim().slice(0, 80),
        projectId: thread.projectId,
        existingThreadId: threadId,
      },
    });
    if (result._tag === "Success") return openPage(environmentId, result.value.id);
    if (isAtomCommandInterrupted(result)) return;
    toastManager.add({
      type: "error",
      title: m(msg("Could not turn thread into a bot")),
      description: errorDisplayMessage(squashAtomCommandFailure(result), m) ?? m(msg("Try again.")),
    });
  };
}
