import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@oper8/client-runtime/errors";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@oper8/client-runtime/state/runtime";
import type { EnvironmentId } from "@oper8/contracts/baseSchemas";
import type {
  O8JobLineAddInput,
  O8JobLineChangeInput,
  O8JobLineRemoveInput,
  O8JobLineSteerInput,
} from "@oper8/contracts/o8JobLine";
import { useGT, useMessages } from "gt-react";

import { o8JobLine } from "../../state/o8JobLine";
import { useAtomCommand } from "../../state/use-atom-command";
import { stackedThreadToast, toastManager } from "../ui/toast";

/** The owner's changes to a line. Each says why when it fails, and answers whether it worked. */
export function useLineCommands(environmentId: EnvironmentId) {
  const gt = useGT();
  const m = useMessages();
  const allowed = useAtomValue(o8JobLine.steer.permissionAtom(environmentId));
  const add = useAtomCommand(o8JobLine.add, { label: "oper8 add to the line" });
  const change = useAtomCommand(o8JobLine.change, { label: "oper8 change a job" });
  const remove = useAtomCommand(o8JobLine.remove, { label: "oper8 remove a job" });
  const steer = useAtomCommand(o8JobLine.steer, { label: "oper8 steer the line" });
  const worked = async <A, E>(run: Promise<AtomCommandResult<A, E>>) => {
    const result = await run;
    if (result._tag === "Success") return true;
    if (!isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Could not change the line`,
          description: thrownErrorMessage(error, m) ?? String(error),
        }),
      );
    }
    return false;
  };
  return {
    allowed,
    add: (input: O8JobLineAddInput) => worked(add({ environmentId, input })),
    change: (input: O8JobLineChangeInput) => worked(change({ environmentId, input })),
    remove: (input: O8JobLineRemoveInput) => worked(remove({ environmentId, input })),
    steer: (input: O8JobLineSteerInput) => worked(steer({ environmentId, input })),
  };
}
