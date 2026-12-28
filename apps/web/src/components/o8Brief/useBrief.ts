import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@oper8/client-runtime/environment";
import { thrownErrorMessage } from "@oper8/client-runtime/errors";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@oper8/client-runtime/state/runtime";
import type { ScopedThreadRef } from "@oper8/contracts/environment";
import { useNavigate } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";

import { o8Brief } from "../../state/o8Brief";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { closeBrief } from "./briefDialogStore";

/** `brief` is undefined until the server answered, and null while the chat has none. */
export function useBrief({ environmentId, threadId }: ScopedThreadRef) {
  const { data, error } = useEnvironmentQuery(o8Brief.live({ environmentId, input: { threadId } }));
  return { brief: data?.brief, failed: error !== null };
}

/** What the person can do with a brief. Each says why when it fails, and answers whether it worked. */
export function useBriefCommands({ environmentId, threadId }: ScopedThreadRef) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const allowed = useAtomValue(o8Brief.carryOn.permissionAtom(environmentId));
  const strike = useAtomCommand(o8Brief.strike, { label: "oper8 strike a rule" });
  const request = useAtomCommand(o8Brief.request, { label: "oper8 ask for a brief" });
  const carryOn = useAtomCommand(o8Brief.carryOn, { label: "oper8 carry on in a fresh chat" });

  const value = async <A, E>(title: string, run: Promise<AtomCommandResult<A, E>>) => {
    const result = await run;
    if (result._tag === "Success") return result.value;
    if (!isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title,
          description: thrownErrorMessage(error, m) ?? String(error),
        }),
      );
    }
    return null;
  };
  const show = (thread: ScopedThreadRef) => {
    closeBrief();
    return navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(thread) });
  };

  return {
    allowed,
    show,
    strike: (rule: string, struck: boolean) =>
      value(
        gt`Could not change the rule`,
        strike({ environmentId, input: { threadId, rule, struck } }),
      ),
    request: async () =>
      (await value(
        gt`Could not ask for the brief`,
        request({ environmentId, input: { threadId } }),
      )) !== null,
    carryOn: async () => {
      const fresh = await value(
        gt`Could not start the fresh chat`,
        carryOn({ environmentId, input: { threadId } }),
      );
      if (fresh !== null) await show(scopeThreadRef(environmentId, fresh.threadId));
    },
  };
}
