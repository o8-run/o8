import { useAtomValue } from "@effect/atom-react";
import type { ScopedThreadRef } from "@oper8/contracts/environment";

import { cn } from "~/lib/utils";
import { childThreadApprovalsAtom, environmentThreadDetails } from "../../state/threads";
import { ApprovalAnswer, answersInPlace } from "../chat/ApprovalAnswer";

/**
 * The approval a sidebar row is waiting on, answered on the row. A thread's own approval comes
 * before one an agent of it raised; one that needs its detail read is left to the thread.
 */
export function SidebarRowApproval(props: {
  readonly threadRef: ScopedThreadRef;
  readonly title: string;
  readonly className?: string;
}) {
  const own = useAtomValue(environmentThreadDetails.pendingRequestsAtom(props.threadRef));
  const children = useAtomValue(childThreadApprovalsAtom(props.threadRef));
  const first = own?.approvals[0];
  const entry =
    first === undefined
      ? (children[0] ?? null)
      : { thread: props.threadRef, title: props.title, approval: first };
  if (entry === null || !answersInPlace(entry)) return null;
  return (
    <div
      data-sidebar-row-approval
      // Inside the row's own button: an answer must not also open the thread.
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
      className={cn("flex min-w-0 items-center gap-1.5 pb-1.5 text-xs", props.className)}
    >
      <span className="min-w-0 flex-1 truncate font-mono text-muted-foreground">
        {entry.approval.detail || entry.approval.requestKind}
      </span>
      <span className="flex shrink-0 items-center gap-1.5">
        <ApprovalAnswer entry={entry} title={entry.title} />
      </span>
    </div>
  );
}
