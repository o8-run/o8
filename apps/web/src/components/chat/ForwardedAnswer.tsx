import type { AssistantCitation } from "@oper8/contracts/assistantCitations";
import type { ForwardedAnswerRecord } from "@oper8/contracts/composerContext";
import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { ForwardIcon } from "lucide-react";

import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";
import ChatMarkdown from "../ChatMarkdown";
import { ContextChip, ContextChipLabel } from "../ContextChip";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../ui/popover";
import {
  CitationCardTitle,
  citationCardClassName,
  useCitationSourceLinkProps,
} from "./AssistantCitationChip";

const PLAIN_RUN = /[^\n*_`#[\]()<>|~!\\$]{4,300}/gu;
const PREVIEW_LENGTH = 400;

/** Markdown marks are gone once an answer renders, so the link points at the first plain words. */
function forwardedAnswerCitation(record: ForwardedAnswerRecord): AssistantCitation {
  const { text, messageId } = record.forwarded;
  let found = { text: text.slice(0, 100).trim() || record.title, start: 0 };
  for (const run of text.matchAll(PLAIN_RUN)) {
    const words = run[0].trim();
    if (words.length < 12) continue;
    found = { text: words, start: run.index + run[0].indexOf(words) };
    break;
  }
  return {
    version: 1,
    environmentId: record.environmentId,
    threadId: record.threadId,
    messageId,
    text: found.text,
    start: found.start,
    end: found.start + found.text.length,
    prefix: "",
    suffix: "",
  };
}

function ForwardedAnswerPopup({ record }: { record: ForwardedAnswerRecord }) {
  const { "data-markdown-copy": _copy, ...linkProps } = useCitationSourceLinkProps(
    forwardedAnswerCitation(record),
  );
  return (
    <PopoverPopup side="top" align="start" width="lg" padding="compact" initialFocus={false}>
      <PopoverTitle
        render={<div />}
        className="flex min-w-0 items-baseline justify-between gap-3 text-xs"
      >
        <span className="truncate" dir={textDirection(record.title)}>
          {record.title}
        </span>
        <Link
          {...linkProps}
          className="shrink-0 rounded-sm font-normal text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset focus-visible:outline-none"
        >
          <T>Go to the answer</T>
        </Link>
      </PopoverTitle>
      <div className="mt-2 max-h-80 overflow-y-auto text-sm">
        <ChatMarkdown text={record.forwarded.text} cwd={undefined} parseRawHtml={false} />
        {record.forwarded.cut ? (
          <p className="mt-2 text-xs text-muted-foreground">
            <T>This is the start. The rest is in the other chat.</T>
          </p>
        ) : null}
      </div>
    </PopoverPopup>
  );
}

/** The line a forwarded answer takes in the message box; pointing at it shows the answer. */
export function ForwardedAnswerChip({ record }: { record: ForwardedAnswerRecord }) {
  const gt = useGT();
  const label = gt`Forwarded from ${{ title: record.title }}`;
  return (
    <Popover>
      <PopoverTrigger
        openOnHover
        render={
          <ContextChip
            kind="thread"
            render={<button type="button" />}
            aria-label={gt`${{ label }}. Show details`}
          />
        }
      >
        <ForwardIcon />
        <ContextChipLabel dir={textDirection(label)}>{label}</ContextChipLabel>
      </PopoverTrigger>
      <ForwardedAnswerPopup record={record} />
    </Popover>
  );
}

/** The folded answer in the message it was sent with. */
export function ForwardedAnswerCard({
  record,
  copyMarkdown,
}: {
  record: ForwardedAnswerRecord;
  copyMarkdown: string;
}) {
  const gt = useGT();
  const label = gt`Forwarded from ${{ title: record.title }}`;
  const preview = record.forwarded.text.slice(0, PREVIEW_LENGTH).replace(/\s+/gu, " ");
  return (
    <Popover>
      <PopoverTrigger
        aria-label={gt`${{ label }}. Show details`}
        data-markdown-copy={copyMarkdown}
        render={
          <button type="button" className={cn(citationCardClassName, "w-full cursor-pointer")} />
        }
      >
        <CitationCardTitle>{label}</CitationCardTitle>
        <span className="line-clamp-2" dir={textDirection(preview)}>
          {preview}
        </span>
      </PopoverTrigger>
      <ForwardedAnswerPopup record={record} />
    </Popover>
  );
}
