import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@oper8/contracts/baseSchemas";
import type { O8Bot, O8BotId } from "@oper8/contracts/o8Bots";
import { useGT } from "gt-react";
import { useState } from "react";

import { o8Bots } from "../../state/o8Bots";
import { useAtomCommand } from "../../state/use-atom-command";
import { useWorked } from "../o8/useWorked";

/** Words not sent yet, which outlive the box they were written in. */
const unsent = new Map<O8BotId, string>();

/** Everything about a box that gives a bot something to do, apart from how it looks. */
export function useAskBot(environmentId: EnvironmentId, bot: O8Bot) {
  const gt = useGT();
  const worked = useWorked();
  const allowed = useAtomValue(o8Bots.ask.permissionAtom(environmentId));
  const ask = useAtomCommand(o8Bots.ask, { reportFailure: false });
  const [text, setText] = useState(() => unsent.get(bot.id) ?? "");
  const [sending, setSending] = useState(false);
  const words = text.trim();
  const write = (next: string) => {
    unsent.set(bot.id, next);
    setText(next);
  };
  const send = async () => {
    if (words === "" || sending || !allowed) return;
    setSending(true);
    const result = await ask({ environmentId, input: { botId: bot.id, text: words } });
    setSending(false);
    if (worked(gt`Could not send it to ${{ name: bot.name }}`, result)) write("");
  };
  return {
    label: gt`Give ${{ name: bot.name }} something to do`,
    text,
    write,
    send,
    allowed,
    sending,
    ready: allowed && !sending && words !== "",
  };
}
