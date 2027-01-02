import { o8BotChatIds } from "@oper8/client-runtime/state/o8-bot-page";
import type { EnvironmentId, ThreadId } from "@oper8/contracts/baseSchemas";
import type { O8BotId, O8BotRun } from "@oper8/contracts/o8Bots";
import { useNavigate, useParams } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";

import { usePrimaryEnvironmentId } from "../../state/environments";
import { o8Bots } from "../../state/o8Bots";
import { useEnvironmentQuery } from "../../state/query";

const useBotState = (environmentId: EnvironmentId | null) =>
  useEnvironmentQuery(
    environmentId === null ? null : o8Bots.live({ environmentId, input: {} }),
    useMessages(),
  ).data;

/** The bots of a computer that are in use. */
export const useBots = (environmentId: EnvironmentId | null) =>
  (useBotState(environmentId)?.bots ?? []).filter((bot) => bot.archivedAt === null);

/** Keeps what the sidebar already lists under Bots out of its list of chats. */
export function useWithoutBotChats() {
  const environmentId = usePrimaryEnvironmentId();
  const botChats = o8BotChatIds(useBotState(environmentId));
  return (thread: { readonly environmentId: EnvironmentId; readonly id: ThreadId }) =>
    thread.environmentId !== environmentId || !botChats.has(thread.id);
}

/** Why a run ended without a result. */
export function useWhyStuck() {
  const gt = useGT();
  return ({ status }: O8BotRun) =>
    status === "needs_you"
      ? gt`It needs something from you`
      : status === "blocked"
        ? gt`Something outside stops it`
        : gt`It stopped before it was done`;
}

export function useOpenBotPage() {
  const navigate = useNavigate();
  return (environmentId: EnvironmentId, botId: O8BotId) =>
    void navigate({ to: "/bots/$environmentId/$botId", params: { environmentId, botId } });
}

/** The bot whose page is on the screen. */
export const useShownBotId = () => useParams({ strict: false, select: ({ botId }) => botId });

/** The chat that is on the screen. */
export const useShownThreadId = () =>
  useParams({ strict: false, select: ({ threadId }) => threadId });
