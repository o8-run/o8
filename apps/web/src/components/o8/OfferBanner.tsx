import { useGT } from "gt-react";
import { CheckIcon, TriangleAlertIcon, XIcon } from "lucide-react";
import type { ReactNode } from "react";

import { ComposerBanner } from "../chat/ComposerBanner";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";

/**
 * Something oper8 offers to do, attached to the message box, with a yes and a not now. After a
 * design by Phil Pitus (https://x.com/pitus_/status/2131039108982038843); no code was taken
 * from it.
 */
export function OfferBanner(props: {
  readonly state: "asking" | "working" | "saved" | "failed";
  readonly icon: ReactNode;
  readonly title: string;
  readonly detail: string;
  /** What a yes agrees to, in full. */
  readonly quote?: string;
  /** What the yes says when it does more than agree. */
  readonly yesLabel?: string;
  /** Where a finished one leads. */
  readonly open?: (() => void) | undefined;
  readonly onYes: () => void;
  readonly onNo: () => void;
}) {
  const gt = useGT();
  const { state, quote } = props;
  return (
    <ComposerBanner.Attachment className="transition-[opacity,translate] duration-200 ease-out starting:translate-y-2 starting:opacity-0 motion-reduce:transition-none">
      <ComposerBanner.Root role="status" density="spacious" data-slot="o8-offer">
        <div className="flex min-h-9 flex-wrap items-center gap-x-3 gap-y-2">
          <span className="flex size-4 flex-none items-center justify-center text-muted-foreground [&>svg]:size-4">
            {state === "working" ? (
              <Spinner aria-hidden />
            ) : state === "saved" ? (
              <CheckIcon className="text-success" />
            ) : state === "failed" ? (
              <TriangleAlertIcon className="text-warning" />
            ) : (
              props.icon
            )}
          </span>
          <div
            key={state}
            className="min-w-40 flex-1 transition-opacity duration-150 ease-out starting:opacity-0 motion-reduce:transition-none"
          >
            <p className="truncate text-sm/5 font-medium text-foreground">{props.title}</p>
            <p className="text-xs/4 text-pretty text-muted-foreground">{props.detail}</p>
            {quote === undefined ? null : (
              <p className="mt-1 text-sm/5 text-pretty text-foreground">{quote}</p>
            )}
          </div>
          {state === "asking" ? (
            <div className="ms-auto flex gap-1.5">
              <Button size="compact" variant="ghost" onClick={props.onNo}>
                {gt`Not now`}
              </Button>
              <Button size="compact" onClick={props.onYes}>
                {props.yesLabel ?? gt`Yes`}
              </Button>
            </div>
          ) : state === "saved" && props.open !== undefined ? (
            <Button size="compact" className="ms-auto" onClick={props.open}>
              {gt`Open`}
            </Button>
          ) : state === "failed" ? (
            <div className="ms-auto flex gap-1.5">
              <Button size="compact" variant="outline" onClick={props.onYes}>
                {gt`Try again`}
              </Button>
              <Button
                size="icon-xs"
                variant="ghost"
                className="size-7"
                aria-label={gt`Dismiss`}
                onClick={props.onNo}
              >
                <XIcon />
              </Button>
            </div>
          ) : null}
        </div>
      </ComposerBanner.Root>
    </ComposerBanner.Attachment>
  );
}
