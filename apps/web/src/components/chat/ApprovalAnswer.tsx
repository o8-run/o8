import { isAtomCommandInterrupted } from "@oper8/client-runtime/state/runtime";
import type { ChildThreadApproval } from "@oper8/client-runtime/state/thread-requests";
import { AuthOrchestrationOperateScope } from "@oper8/contracts/auth";
import { useGT } from "gt-react";
import { useState } from "react";

import { useEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { toastManager } from "../ui/toast";
import { ComposerPendingApprovalActions } from "./ComposerPendingApprovalActions";

/** Push hooks and full-access overrides need their detail read first, so those open the thread. */
export function answersInPlace(entry: ChildThreadApproval): boolean {
  const { approval } = entry;
  return (
    approval.responseCapability === "live" && !approval.pushHooks && !approval.fullAccessOverride
  );
}

/** Approve and Decline for one waiting approval, usable outside the thread that raised it. */
export function ApprovalAnswer({ entry, title }: { entry: ChildThreadApproval; title: string }) {
  const gt = useGT();
  const canRespond = useEnvironmentScope(entry.thread.environmentId, AuthOrchestrationOperateScope);
  const respond = useAtomCommand(threadEnvironment.respondToApproval, { reportFailure: false });
  const [responding, setResponding] = useState(false);
  return (
    <ComposerPendingApprovalActions
      environmentId={entry.thread.environmentId}
      requestId={entry.approval.requestId}
      isResponding={responding}
      canRespond
      disabled={!canRespond}
      options={entry.approval.options}
      onRespondToApproval={async (requestId, decision) => {
        if (!canRespond || responding) return;
        setResponding(true);
        const result = await respond({
          environmentId: entry.thread.environmentId,
          input: { threadId: entry.thread.threadId, requestId, decision },
        });
        setResponding(false);
        if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
          toastManager.add({ type: "error", title: gt`Could not answer ${{ title }}` });
        }
        return result;
      }}
    />
  );
}
