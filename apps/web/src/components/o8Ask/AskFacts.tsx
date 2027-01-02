import { o8AskExcerpt, o8AskTextParts } from "@oper8/client-runtime/state/o8-ask-question";
import type { O8AskAction, O8AskReplyTo } from "@oper8/contracts/o8Ask";
import { T, useGT } from "gt-react";
import { ArrowUpRightIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { cn } from "../../lib/utils";
import { InlineButton } from "../ui/button";

/** What an agent wrote, with the web addresses in it as links. */
function Said({ text }: { readonly text: string }) {
  return o8AskTextParts(text).map(({ at, text: part, href }) =>
    href === null ? (
      part
    ) : (
      <a
        key={at}
        href={href}
        target="_blank"
        rel="noreferrer noopener"
        className="underline decoration-muted-foreground/50 underline-offset-2 wrap-anywhere hover:decoration-current"
      >
        {part}
      </a>
    ),
  );
}

/** What the action answers, in its author's words. A stranger wrote it, so nothing in it is a link. */
function ReplyTo({ who, text, link }: O8AskReplyTo) {
  const gt = useGT();
  const [whole, setWhole] = useState(false);
  const excerpt = o8AskExcerpt(text);
  return (
    <figure className="flex flex-col items-start gap-1 rounded-lg bg-foreground/5 px-3 py-2">
      <figcaption className="max-w-full font-medium wrap-anywhere" dir="auto">
        {link === undefined ? (
          who
        ) : (
          <a
            href={link}
            target="_blank"
            rel="noreferrer noopener"
            aria-label={gt`Open what ${{ who }} wrote`}
            className="inline-flex items-center gap-1 underline-offset-2 hover:underline"
          >
            {who}
            <ArrowUpRightIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          </a>
        )}
      </figcaption>
      <blockquote className="max-w-full whitespace-pre-wrap wrap-anywhere" dir="auto">
        {whole ? text : (excerpt ?? text)}
      </blockquote>
      {excerpt === null ? null : (
        <InlineButton tone="muted" aria-expanded={whole} onClick={() => setWhole(!whole)}>
          {whole ? gt`Show less` : gt`Show all`}
        </InlineButton>
      )}
    </figure>
  );
}

function Fact(props: { readonly name: string; readonly children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{props.name}</dt>
      <dd className="min-w-0 break-words" dir="auto">
        {props.children}
      </dd>
    </>
  );
}

/** What a yes would do: the action, who sees it, and whether it can be taken back. */
export function AskFacts(props: {
  readonly action: O8AskAction;
  /** Where the title already stands above, it is not said twice. */
  readonly titled?: boolean;
}) {
  const { title, does, seenBy, undo, notChecked, replyTo } = props.action;
  const gt = useGT();
  const titled =
    props.titled === true ? null : (
      <p className="font-medium break-words" dir="auto">
        {title}
      </p>
    );
  const said = (
    <p className="break-words" dir="auto">
      <Said text={does} />
    </p>
  );
  return (
    <div className="flex flex-col gap-2 text-sm leading-5">
      {replyTo === undefined ? (
        <div className="flex flex-col gap-0.5">
          {titled}
          {said}
        </div>
      ) : (
        <>
          {titled}
          <ReplyTo {...replyTo} />
          {said}
        </>
      )}
      <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-1">
        <Fact name={gt`Seen by`}>
          <Said text={seenBy} />
        </Fact>
        <Fact name={gt`Undo`}>
          <span
            className={cn(
              "font-medium",
              undo.possible ? "text-success-foreground" : "text-destructive-foreground",
            )}
          >
            {undo.possible ? <T>Yes.</T> : <T>No.</T>}
          </span>{" "}
          <Said text={undo.how} />
        </Fact>
        {notChecked === null ? null : (
          <Fact name={gt`Not checked`}>
            <Said text={notChecked} />
          </Fact>
        )}
      </dl>
    </div>
  );
}
