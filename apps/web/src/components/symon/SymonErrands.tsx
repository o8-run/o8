import { useAtomValue } from "@effect/atom-react";
import { type O8Need, o8NeedIn } from "@oper8/client-runtime/state/o8-needs-you";
import { type EnvironmentId, ThreadId } from "@oper8/contracts/baseSchemas";
import type { O8SymonErrandOut } from "@oper8/contracts/o8Symon";
import type { EnvironmentSymonErrand } from "@oper8/contracts/speech";
import { useGT } from "gt-react";
import { ReplyIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { cn } from "../../lib/utils";
import { useThreadShell } from "../../state/entities";
import { o8NeedsAtom } from "../../state/o8NeedsYou";
import ChatMarkdown from "../ChatMarkdown";
import { NeedBody } from "../o8NeedsYou/NeedBody";
import { useNeedText } from "../o8NeedsYou/needText";
import { useNeedOpens } from "../o8NeedsYou/useNeedOpens";
import { RelativeTimeLabel } from "../sidebar/SidebarThreadRow";
import { Button } from "../ui/button";

/** What opens by itself takes no answer for this long, so none is given unread. */
const UNREAD_MS = 400;

function Answer(props: { readonly need: O8Need }) {
  const opens = useNeedOpens();
  const { title, why } = useNeedText(props.need);
  const [shownAt] = useState(() => performance.now());
  return (
    <div
      className="flex flex-col gap-3 px-3 pt-1 pb-3 pl-6.5"
      onClickCapture={(event) => {
        if (performance.now() - shownAt >= UNREAD_MS) return;
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      {props.need.kind === "approval" ? (
        <p className="text-xs text-muted-foreground">{why}</p>
      ) : (
        <p className="text-sm">{title}</p>
      )}
      <NeedBody need={props.need} onDone={() => undefined} {...opens} />
    </div>
  );
}

function Out(props: {
  readonly environmentId: EnvironmentId;
  readonly errand: O8SymonErrandOut;
  readonly onReply: (errand: EnvironmentSymonErrand) => void;
}) {
  const { environmentId, errand } = props;
  const gt = useGT();
  const threadId = ThreadId.make(errand.threadId);
  const shell = useThreadShell({ environmentId, threadId });
  const need = useAtomValue(o8NeedsAtom, (needs) => o8NeedIn(needs, { environmentId, threadId }));
  const { onOpenThread } = useNeedOpens();
  const waits = need !== undefined || shell?.pendingSubagentRequest != null;
  const title = shell?.title ?? errand.title;
  return (
    <li>
      <div className="group/out flex items-center rounded-lg pr-1 hover:bg-accent/50">
        <button
          type="button"
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-lg px-3 py-1.5 text-left text-xs text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          onClick={() => onOpenThread(environmentId, threadId)}
        >
          <span
            aria-hidden
            className={cn("size-1.5 shrink-0 rounded-full", waits ? "bg-warning" : "bg-primary")}
          />
          <span className="min-w-0 truncate text-foreground" dir="auto">
            {title}
          </span>
          {errand.project ? <span className="shrink-0 truncate">{errand.project}</span> : null}
          <span className="ml-auto shrink-0 pl-2 tabular-nums">
            {waits ? gt`waits for you` : <RelativeTimeLabel timestamp={errand.at} />}
          </span>
        </button>
        <Button
          size="icon-xs"
          variant="ghost-muted"
          aria-label={gt`Write to ${{ title }}`}
          onClick={() => props.onReply({ threadId, title, project: errand.project })}
        >
          <ReplyIcon aria-hidden />
        </Button>
      </div>
      {need === undefined ? null : <Answer key={need.key} need={need} />}
    </li>
  );
}

/** The chats working for him right now. One that stands still for the person is answered here. */
export function SymonErrandsOut(props: {
  readonly environmentId: EnvironmentId;
  readonly out: ReadonlyArray<O8SymonErrandOut>;
  readonly onReply: (errand: EnvironmentSymonErrand) => void;
}) {
  const gt = useGT();
  if (props.out.length === 0) return null;
  return (
    <ul
      aria-label={gt`Out for Symon`}
      className="mx-auto flex max-h-[45dvh] w-full max-w-(--chat-content-max-width) flex-col overflow-y-auto pb-1.5"
    >
      {props.out.map((errand) => (
        <Out
          key={errand.threadId}
          environmentId={props.environmentId}
          errand={errand}
          onReply={props.onReply}
        />
      ))}
    </ul>
  );
}

/** What came back from a chat he sent work to. */
export function SymonErrandBack(props: {
  readonly environmentId: EnvironmentId;
  readonly errand: EnvironmentSymonErrand;
  readonly text: string;
  readonly onReply: (errand: EnvironmentSymonErrand) => void;
}): ReactNode {
  const { errand } = props;
  const gt = useGT();
  const { onOpenThread } = useNeedOpens();
  return (
    <div className="flex flex-col items-start gap-1.5 rounded-2xl border bg-card/60 px-4 py-3">
      <button
        type="button"
        className="flex max-w-full cursor-pointer items-center gap-2 rounded-sm text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        onClick={() => onOpenThread(props.environmentId, ThreadId.make(errand.threadId))}
      >
        <span className="min-w-0 truncate font-medium text-foreground" dir="auto">
          {errand.title}
        </span>
        <span className="shrink-0">{errand.project}</span>
      </button>
      <div className="w-full min-w-0">
        <ChatMarkdown text={props.text} cwd={undefined} isStreaming={false} lineBreaks />
      </div>
      <Button
        size="xs"
        variant="ghost-muted"
        className="-ml-2"
        onClick={() => props.onReply(errand)}
      >
        <ReplyIcon aria-hidden />
        {gt`Reply`}
      </Button>
    </div>
  );
}
