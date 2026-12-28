import { scopeThreadRef } from "@oper8/client-runtime/environment";
import { thrownErrorMessage } from "@oper8/client-runtime/errors";
import { isAtomCommandInterrupted } from "@oper8/client-runtime/state/runtime";
import { ThreadId, type EnvironmentId } from "@oper8/contracts/baseSchemas";
import { useNavigate } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";

import { defineO8WebFeature, type O8ComposerRecipient } from "../../o8/webFeature";
import { o8Bots } from "../../state/o8Bots";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import { toastManager } from "../ui/toast";
import { SidebarBotsSection } from "./SidebarBotsSection";
import { useHasSymon } from "../symon/hasSymon";

function useBotComposerRecipients(
  environmentId: EnvironmentId | null,
): ReadonlyArray<O8ComposerRecipient> {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const hasSymon = useHasSymon();
  const mentionBot = useAtomCommand(o8Bots.mention, { label: "oper8 mention bot" });
  const stateResult = useEnvironmentQuery(
    environmentId !== null ? o8Bots.live({ environmentId, input: {} }) : null,
    m,
  );
  const activeBots = (stateResult.data?.bots ?? []).filter((bot) => bot.archivedAt === null);

  const recipients: Array<O8ComposerRecipient> = activeBots.map((bot) => ({
    id: bot.id,
    kind: "bot",
    name: bot.name,
    handle: bot.handle,
    subtitle: `@${bot.handle}`,
    send: async ({ environmentId: targetEnvId, originThreadId, text }) => {
      const result = await mentionBot({
        environmentId: targetEnvId,
        input: {
          botId: bot.id,
          originThreadId: ThreadId.make(originThreadId),
          text,
        },
      });
      if (result._tag === "Failure") {
        if (!isAtomCommandInterrupted(result)) {
          toastManager.add({
            type: "error",
            title: gt`Could not message @${bot.handle}`,
            description: thrownErrorMessage(result.cause),
          });
        }
        return;
      }
      toastManager.add({
        type: "info",
        title: gt`Sent to @${bot.handle}`,
        description: gt`Replied in ${bot.name}'s permanent thread without waking this chat.`,
        actionProps: {
          children: gt`Open`,
          onClick: () => {
            void navigate({
              to: "/$environmentId/$threadId",
              params: buildThreadRouteParams(scopeThreadRef(targetEnvId, result.value.botThreadId)),
            });
          },
        },
      });
    },
  }));

  if (!hasSymon) return recipients;
  recipients.push({
    id: "symon",
    kind: "symon",
    name: "Symon",
    handle: "symon",
    subtitle: "@symon",
    send: async () => {
      void navigate({ to: "/symon" });
    },
  });

  return recipients;
}

export const O8BotsWebFeature = defineO8WebFeature({
  id: "o8.bots",
  sidebarSection: SidebarBotsSection,
  useComposerRecipients: useBotComposerRecipients,
});
