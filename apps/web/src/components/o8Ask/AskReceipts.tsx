import { useAtomValue } from "@effect/atom-react";
import {
  type EnvironmentO8Ask,
  newestO8AskFirst,
  o8AskChangedAt,
} from "@oper8/client-runtime/state/o8-ask";
import { AuthOrchestrationOperateScope } from "@oper8/contracts/auth";
import type { EnvironmentId, ThreadId } from "@oper8/contracts/baseSchemas";
import type { O8AskStatus } from "@oper8/contracts/o8Ask";
import { T, useGT } from "gt-react";
import { CheckIcon, CircleAlertIcon, ClockIcon, Undo2Icon, XIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { cn } from "../../lib/utils";
import { everyO8AskAtom, o8Ask } from "../../state/o8Ask";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { useInlineActionConfirm } from "../pullRequest/useInlineActionConfirm";
import { RelativeTimeLabel } from "../sidebar/SidebarThreadRow";
import { Button } from "../ui/button";
import { useAskWords } from "./askText";

const SHOWN = 5;

const LOOK: Record<O8AskStatus, { readonly Icon: typeof CheckIcon; readonly look: string }> = {
  waiting: { Icon: ClockIcon, look: "text-muted-foreground" },
  allowed: { Icon: ClockIcon, look: "text-muted-foreground" },
  replied: { Icon: ClockIcon, look: "text-muted-foreground" },
  done: { Icon: CheckIcon, look: "text-success-foreground" },
  failed: { Icon: CircleAlertIcon, look: "text-destructive-foreground" },
  refused: { Icon: XIcon, look: "text-muted-foreground" },
  closed: { Icon: XIcon, look: "text-muted-foreground" },
  undoing: { Icon: Undo2Icon, look: "text-muted-foreground" },
  undone: { Icon: Undo2Icon, look: "text-muted-foreground" },
};

function Receipt(props: {
  readonly ask: EnvironmentO8Ask;
  readonly onOpenThread: (environmentId: EnvironmentId, threadId: ThreadId) => void;
}) {
  const { ask } = props;
  const gt = useGT();
  const words = useAskWords();
  const undo = useAtomCommand(o8Ask.undo);
  const allowed = useEnvironmentScope(ask.environmentId, AuthOrchestrationOperateScope);
  const confirm = useInlineActionConfirm(ask.id);
  const { Icon, look } = LOOK[ask.status];
  return (
    <li className="flex items-center gap-2 rounded-xl pr-4 hover:bg-accent/50">
      <button
        type="button"
        className="flex min-w-0 flex-1 cursor-pointer items-start gap-3 rounded-xl py-2 pl-4 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        onClick={() => props.onOpenThread(ask.environmentId, ask.threadId)}
      >
        <span aria-hidden className="flex h-5 w-2 shrink-0 items-center justify-center">
          <Icon className={cn("size-3.5 shrink-0", look)} />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-sm leading-5 break-words" dir="auto">
            {ask.action.title}
          </span>
          <span className="text-xs leading-4 break-words text-muted-foreground" dir="auto">
            {words.outcome(ask)}
          </span>
        </span>
      </button>
      {ask.status === "done" && ask.action.undo.possible ? (
        <Button
          size="sm"
          variant="outline"
          disabled={!allowed}
          {...confirm.props("undo", () => {
            void undo({ environmentId: ask.environmentId, input: { askId: ask.id } });
          })}
        >
          {confirm.isArmed("undo") ? gt`Tell the agent to undo it` : gt`Undo`}
        </Button>
      ) : null}
      <span className="min-w-8 shrink-0 text-right text-xs text-muted-foreground tabular-nums">
        <RelativeTimeLabel timestamp={o8AskChangedAt(ask)} />
      </span>
    </li>
  );
}

function Receipts(props: {
  readonly title: ReactNode;
  readonly receipts: ReadonlyArray<EnvironmentO8Ask>;
  readonly onOpenThread: (environmentId: EnvironmentId, threadId: ThreadId) => void;
}) {
  const { receipts } = props;
  const [all, setAll] = useState(false);
  if (receipts.length === 0) return null;
  return (
    <section className="flex flex-col gap-1 pt-4">
      <h2 className="px-4 text-xs text-muted-foreground">{props.title}</h2>
      <ul className="flex flex-col">
        {(all ? receipts : receipts.slice(0, SHOWN)).map((ask) => (
          <Receipt key={ask.id} ask={ask} onOpenThread={props.onOpenThread} />
        ))}
      </ul>
      {all || receipts.length <= SHOWN ? null : (
        <div className="px-1.5">
          <Button size="sm" variant="ghost-muted" onClick={() => setAll(true)}>
            <T>Show older</T>
          </Button>
        </div>
      )}
    </section>
  );
}

/** What went ahead by itself, then what came of every yes and no. Newest first. */
export function AskReceipts(props: {
  readonly onOpenThread: (environmentId: EnvironmentId, threadId: ThreadId) => void;
}) {
  const receipts = [...useAtomValue(everyO8AskAtom).values()]
    .filter(({ status }) => status !== "waiting")
    .toSorted(newestO8AskFirst);
  return (
    <>
      <Receipts
        title={<T>Done for you</T>}
        receipts={receipts.filter(({ withoutCard }) => withoutCard === true)}
        onOpenThread={props.onOpenThread}
      />
      <Receipts
        title={<T>What came of your answers</T>}
        receipts={receipts.filter(({ withoutCard }) => withoutCard !== true)}
        onOpenThread={props.onOpenThread}
      />
    </>
  );
}
