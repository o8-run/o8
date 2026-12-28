import type { EnvironmentSymonBriefing } from "@oper8/contracts/speech";

import { CheckIcon } from "lucide-react";

import { cn } from "../../lib/utils";

/** One finished thing, over its photo when it has one; a button when it is there to be picked. */
export function SymonCard({
  card,
  picked = false,
  onPick,
}: {
  readonly card: EnvironmentSymonBriefing["cards"][number];
  readonly picked?: boolean;
  readonly onPick?: () => void;
}) {
  const pictured = card.image !== undefined;
  const Tag = onPick ? "button" : "div";
  return (
    <Tag
      {...(onPick ? { type: "button", "aria-pressed": picked, onClick: onPick } : {})}
      className={cn(
        "relative flex min-w-0 flex-1 flex-col justify-end overflow-hidden rounded-2xl bg-muted p-2.5 text-left @xl:p-4",
        onPick ? "group cursor-pointer outline-none" : "@xl:first:flex-[1.35]",
        pictured && "h-42 @xl:h-53",
      )}
    >
      {pictured ? (
        <>
          <img
            src={card.image}
            alt=""
            className="absolute inset-0 size-full object-cover object-top"
          />
          <div
            aria-hidden
            className="absolute inset-0 bg-linear-to-b from-black/0 from-35% to-black/85"
          />
        </>
      ) : null}
      <div
        className={cn(
          "o8-briefing-serif relative line-clamp-2 text-sm leading-tight @xl:text-lg @xl:leading-tight",
          pictured && "text-white",
        )}
      >
        {card.title}
      </div>
      {card.detail ? (
        <div
          className={cn(
            "relative mt-0.5 line-clamp-3 text-xs leading-snug",
            pictured ? "text-white/80" : "text-muted-foreground",
          )}
        >
          {card.detail}
        </div>
      ) : null}
      {onPick ? (
        // Over the photo, which would cover an outline of the card itself.
        <span
          aria-hidden
          className={cn(
            "absolute inset-0 rounded-[inherit] ring-inset group-focus-visible:ring-3 group-focus-visible:ring-ring",
            picked && "ring-3 ring-primary",
          )}
        >
          {picked ? (
            <span className="absolute top-2.5 right-2.5 flex size-6 items-center justify-center rounded-full bg-primary text-primary-foreground">
              <CheckIcon className="size-3.5" />
            </span>
          ) : null}
        </span>
      ) : null}
    </Tag>
  );
}
