import { thrownErrorMessage } from "@oper8/client-runtime/errors";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@oper8/client-runtime/state/runtime";
import { useMessages } from "gt-react";

import { stackedThreadToast, toastManager } from "../ui/toast";

/** Says why a command failed, and answers whether it worked. */
export function useWorked() {
  const m = useMessages();
  return <A, E>(title: string, result: AtomCommandResult<A, E>) => {
    if (result._tag === "Success") return true;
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
    return false;
  };
}
