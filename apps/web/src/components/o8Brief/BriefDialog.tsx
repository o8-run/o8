import { threadRuntimeCanArchive } from "@oper8/client-runtime/state/models";
import type { ThreadId } from "@oper8/contracts/baseSchemas";
import type { ScopedThreadRef } from "@oper8/contracts/environment";
import type { O8Brief, O8BriefRule, O8BriefStep } from "@oper8/contracts/o8Brief";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import { ArrowRightIcon, CheckIcon, CircleDotIcon, CircleIcon } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";

import { cn } from "../../lib/utils";
import { defineO8WebFeature } from "../../o8/webFeature";
import { useQuietThreadShell } from "../../state/entities";
import { textDirection } from "../../textDirection";
import { RelativeTime } from "../RelativeTime";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "../ui/dialog";
import { useBriefDialog } from "./briefDialogStore";
import { useBrief, useBriefCommands } from "./useBrief";

const STEP_LABEL = {
  done: msg({ context: "a step in a brief" })`Done`,
  now: msg({ context: "a step in a brief" })`Now`,
  next: msg({ context: "a step in a brief" })`Next`,
} as const;

function Part(props: { readonly title: string; readonly children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-xs text-muted-foreground">{props.title}</h3>
      <ul className="flex flex-col gap-2 text-sm">{props.children}</ul>
    </section>
  );
}

const Line = ({ text }: { readonly text: string }) => (
  <li dir={textDirection(text)} className="wrap-anywhere">
    {text}
  </li>
);

function Rule(props: {
  readonly rule: O8BriefRule;
  readonly onStrike?: ((struck: boolean) => Promise<unknown>) | undefined;
}) {
  const { rule, onStrike } = props;
  const gt = useGT();
  const [saving, setSaving] = useState(false);
  const struck = rule.struckAt !== null;
  return (
    <li className="flex items-start gap-3">
      <span className="flex min-w-0 flex-1 flex-col">
        <span
          dir={textDirection(rule.text)}
          className={cn("wrap-anywhere", struck && "text-muted-foreground line-through")}
        >
          {rule.text}
        </span>
        {struck ? (
          <span className="text-xs text-muted-foreground">{gt`Struck. The agent stops following it.`}</span>
        ) : null}
      </span>
      {onStrike ? (
        <Button
          size="micro"
          variant="ghost-muted"
          disabled={saving}
          aria-label={
            struck ? gt`Put back: ${{ rule: rule.text }}` : gt`Strike: ${{ rule: rule.text }}`
          }
          onClick={async () => {
            setSaving(true);
            await onStrike(!struck);
            setSaving(false);
          }}
        >
          {struck ? gt`Put back` : gt({ context: "button, crosses out a rule" })`Strike`}
        </Button>
      ) : null}
    </li>
  );
}

const STEP_ICON = { done: CheckIcon, now: CircleDotIcon, next: CircleIcon } as const;

function Step({ step }: { readonly step: O8BriefStep }) {
  const m = useMessages();
  const Icon = STEP_ICON[step.state];
  return (
    <li className="flex items-start gap-2">
      <Icon
        aria-hidden
        className={cn(
          "mt-0.75 size-3.5 shrink-0",
          step.state === "done"
            ? "text-success"
            : step.state === "now"
              ? "text-primary"
              : "text-muted-foreground/50",
        )}
      />
      <span
        dir={textDirection(step.text)}
        className={cn("min-w-0 wrap-anywhere", step.state === "done" && "text-muted-foreground")}
      >
        <span className="sr-only">{m(STEP_LABEL[step.state])}: </span>
        {step.text}
      </span>
    </li>
  );
}

/** Another chat on this computer. Null when there is none, or when it is gone. */
function useChat({ environmentId }: ScopedThreadRef, threadId: ThreadId | null | undefined) {
  const ref = threadId == null ? null : { environmentId, threadId };
  return useQuietThreadShell(ref) === null ? null : ref;
}

function BriefPage(props: {
  readonly brief: O8Brief;
  readonly onStrike?: ((rule: string, struck: boolean) => Promise<unknown>) | undefined;
}) {
  const { brief, onStrike } = props;
  const gt = useGT();
  return (
    <div className="grid gap-x-10 gap-y-6 pb-2 sm:grid-cols-2">
      <div className="flex min-w-0 flex-col gap-6">
        {brief.now.length > 0 ? (
          <Part title={gt`True now`}>
            {brief.now.map((text) => (
              <Line key={text} text={text} />
            ))}
          </Part>
        ) : null}
        {brief.proof.length > 0 ? (
          <Part title={gt({ context: "heading, what shows the work is right" })`Proof`}>
            {brief.proof.map((text) => (
              <Line key={text} text={text} />
            ))}
          </Part>
        ) : null}
      </div>
      <div className="flex min-w-0 flex-col gap-6">
        {brief.rules.length > 0 ? (
          <Part title={gt`Your rules`}>
            {brief.rules.map((rule) => (
              <Rule
                key={rule.text}
                rule={rule}
                onStrike={onStrike && ((struck) => onStrike(rule.text, struck))}
              />
            ))}
          </Part>
        ) : null}
        {brief.left.length > 0 ? (
          <Part title={gt({ context: "heading, the steps of the work" })`Steps`}>
            {brief.left.map((step) => (
              <Step key={step.text} step={step} />
            ))}
          </Part>
        ) : null}
      </div>
    </div>
  );
}

function BriefBody({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const { brief, failed } = useBrief(threadRef);
  const shell = useQuietThreadShell(threadRef);
  const { allowed, show, strike, request, carryOn } = useBriefCommands(threadRef);
  // What the page was when the person asked for a new one, so the wait ends when it changes.
  const version = brief?.updatedAt ?? "none";
  const [askedAt, setAskedAt] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const asked = askedAt === version;
  const earlier = useChat(threadRef, brief?.carriedFrom);
  const newer = useChat(threadRef, brief?.carriedTo);
  const working = shell !== null && !threadRuntimeCanArchive(shell.runtime);

  const ask = async () => {
    setAskedAt(version);
    if (!(await request())) setAskedAt(null);
  };

  if (brief === undefined) {
    return (
      <DialogHeader>
        <DialogTitle>{gt({ context: "one-page summary of a chat" })`Brief`}</DialogTitle>
        <DialogDescription>
          {failed ? gt`The computer this chat runs on needs an update first.` : gt`Loading…`}
        </DialogDescription>
      </DialogHeader>
    );
  }
  if (brief === null) {
    return (
      <>
        <DialogHeader>
          <DialogTitle>{gt`No brief yet`}</DialogTitle>
          <DialogDescription>
            <T>
              A brief is this chat on one page: the goal, what is true, your rules and what is left.
              Read it instead of the chat, or start a fresh chat from it.
            </T>
          </DialogDescription>
        </DialogHeader>
        <DialogFooter variant="bare">
          <Button size="sm" disabled={!allowed || asked} onClick={() => void ask()}>
            {asked ? gt`The agent is writing it` : gt`Write it now`}
          </Button>
        </DialogFooter>
      </>
    );
  }
  return (
    <>
      <DialogHeader>
        <DialogDescription>
          <T>
            Brief, written <Var>{<RelativeTime timestamp={brief.updatedAt} />}</Var>
          </T>
        </DialogDescription>
        <DialogTitle dir={textDirection(brief.goal)}>{brief.goal}</DialogTitle>
        {earlier ? (
          <Button
            size="compact"
            variant="ghost-muted"
            className="-ms-2 self-start"
            onClick={() => void show(earlier)}
          >
            {gt`Open the chat before this one`}
            <ArrowRightIcon />
          </Button>
        ) : null}
      </DialogHeader>
      <DialogPanel>
        <BriefPage brief={brief} onStrike={allowed && !newer ? strike : undefined} />
      </DialogPanel>
      {newer ? (
        <DialogFooter variant="bare" className="items-center">
          <span className="text-xs text-muted-foreground sm:me-auto">
            {gt`This work went on in a newer chat.`}
          </span>
          <Button size="sm" onClick={() => void show(newer)}>
            {gt`Open the newer chat`}
          </Button>
        </DialogFooter>
      ) : allowed ? (
        <DialogFooter variant="bare" className="items-center">
          <span className="text-xs text-muted-foreground sm:me-auto">
            {working
              ? gt`You can carry on once the agent is done.`
              : gt`The fresh chat gets this page, not the history.`}
          </span>
          <Button size="sm" variant="outline" disabled={asked} onClick={() => void ask()}>
            {asked ? gt`The agent is updating it` : gt`Bring it up to date`}
          </Button>
          <Button
            size="sm"
            disabled={working || starting}
            onClick={async () => {
              setStarting(true);
              await carryOn();
              setStarting(false);
            }}
          >
            {starting ? gt`Starting…` : gt`Carry on in a fresh chat`}
          </Button>
        </DialogFooter>
      ) : null}
    </>
  );
}

function BriefHost() {
  const { open, threadRef } = useBriefDialog();
  const popupRef = useRef<HTMLDivElement>(null);
  return (
    <Dialog open={open} onOpenChange={(next) => useBriefDialog.setState({ open: next })}>
      <DialogContent ref={popupRef} initialFocus={popupRef} className="max-w-3xl">
        {threadRef === null ? null : (
          <BriefBody
            key={`${threadRef.environmentId}:${threadRef.threadId}`}
            threadRef={threadRef}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

export const O8BriefWebFeature = defineO8WebFeature({ id: "brief", host: BriefHost });
