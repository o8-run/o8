import type { ReactNode } from "react";

import { cn } from "~/lib/utils";
import { textDirection } from "../../textDirection";

export function Group(props: {
  readonly title: string;
  /** What can be done with the whole group. */
  readonly end?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <section aria-label={props.title} className="flex flex-col gap-0.5">
      <div className="flex min-h-10 items-center gap-1 pt-3 pr-2 pb-1 pl-2.5">
        <h3 className="min-w-0 flex-1 truncate text-xs font-medium text-muted-foreground">
          {props.title}
        </h3>
        {props.end}
      </div>
      {props.children}
    </section>
  );
}

/** One pull request or job: a title, a line about it, and what can be done with it at the end. */
export function Row(props: {
  readonly mark: ReactNode;
  readonly title: string;
  /** For a line someone agrees to: they read all of it first. */
  readonly wholeTitle?: boolean;
  readonly detail: string;
  readonly expanded?: boolean;
  readonly onClick: () => void;
  readonly end: ReactNode;
}) {
  return (
    <div className="flex items-center gap-2 rounded-lg pr-2 hover:bg-accent/60">
      <button
        type="button"
        aria-expanded={props.expanded}
        className="flex min-w-0 flex-1 cursor-pointer items-start gap-2.5 rounded-lg py-2 pl-2.5 text-left"
        onClick={props.onClick}
      >
        <span aria-hidden className="flex h-5 w-3.5 shrink-0 items-center justify-center">
          {props.mark}
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span
            className={cn("text-sm break-words", props.wholeTitle !== true && "line-clamp-2")}
            dir={textDirection(props.title)}
          >
            {props.title}
          </span>
          <span className="truncate text-xs text-muted-foreground">{props.detail}</span>
        </span>
      </button>
      {props.end}
    </div>
  );
}
