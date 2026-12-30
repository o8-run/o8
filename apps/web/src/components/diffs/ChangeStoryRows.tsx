import type { FileHeadline, PlacedMark } from "@oper8/client-runtime/change-story";
import { foldWords, headlineWords, noteWords } from "@oper8/client-runtime/change-story-copy";
import { useGT, useMessages } from "gt-react";
import {
  CornerDownLeftIcon,
  CornerUpRightIcon,
  MessageSquareIcon,
  MoveIcon,
  ParenthesesIcon,
  PencilLineIcon,
  SplitIcon,
  WrapTextIcon,
} from "lucide-react";

import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Toggle } from "../ui/toggle";
import type { ChangeStory } from "./useChangeStory";

/** Shown only for a change that has something to explain. */
export function ChangeStoryToggle({ story }: { readonly story: ChangeStory }) {
  const gt = useGT();
  if (!story.any) return null;
  return (
    <SharedTooltipTrigger
      render={
        <Toggle
          aria-label={gt`Say what happened`}
          variant="ghost"
          size="sm"
          pressed={story.told}
          onPressedChange={(pressed) => story.setTold(Boolean(pressed))}
        />
      }
      label={story.told ? gt`Show every line` : gt`Say what happened`}
    >
      <MoveIcon className="size-3.5" />
    </SharedTooltipTrigger>
  );
}

function iconOf({ fold, note }: PlacedMark) {
  if (note) return note.kind === "split" ? SplitIcon : ParenthesesIcon;
  switch (fold?.what.kind) {
    case "moved":
      return fold.what.direction === "from" ? CornerDownLeftIcon : CornerUpRightIcon;
    case "renamed":
      return PencilLineIcon;
    case "comments":
      return MessageSquareIcon;
    default:
      return WrapTextIcon;
  }
}

/** What happened under a line of a diff. A press puts lines that were left out back. */
export function ChangeStoryRows(props: {
  readonly marks: ReadonlyArray<PlacedMark>;
  readonly onShow: ((id: string) => void) | undefined;
}) {
  const gt = useGT();
  const messages = useMessages();
  return (
    <div className="font-sans contain-inline-size">
      {props.marks.map((mark) => {
        const Icon = iconOf(mark);
        const { fold, note } = mark;
        if (note) {
          return (
            <p
              key={note.kind === "split" ? note.kind : `${note.change.name}:${note.change.row}`}
              className="flex min-h-7 items-center gap-2 bg-muted/40 px-3 py-1 text-xs text-foreground"
            >
              <Icon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="min-w-0 wrap-anywhere">{noteWords(note, messages)}</span>
            </p>
          );
        }
        if (!fold) return null;
        return (
          <button
            key={fold.id}
            type="button"
            onClick={() => props.onShow?.(fold.id)}
            className="group flex h-7 w-full cursor-pointer items-center gap-2 bg-muted/40 px-3 text-left text-xs text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <Icon aria-hidden className="size-3.5 shrink-0" />
            <span className="truncate">{foldWords(fold, messages)}</span>
            <span className="ml-auto shrink-0">{gt({
              context: "verb, shows hidden lines",
            })`Show`}</span>
          </button>
        );
      })}
    </div>
  );
}

/** How many real changes a file has, in its header. */
export function ChangeHeadline({ headline }: { readonly headline: FileHeadline | null }) {
  const messages = useMessages();
  if (!headline) return null;
  return (
    <span className="shrink-0 whitespace-nowrap font-sans text-2xs text-muted-foreground">
      {headlineWords(headline, messages)}
    </span>
  );
}
