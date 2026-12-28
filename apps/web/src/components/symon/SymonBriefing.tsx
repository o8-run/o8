import { symonBriefingDay } from "@oper8/client-runtime/voice-input";
import type { EnvironmentSymonBriefing } from "@oper8/contracts/speech";
import { useGT, useLocale } from "gt-react";
import type { ReactNode } from "react";

import { cn } from "../../lib/utils";
import { SymonCard } from "./SymonCard";

const serif = "o8-briefing-serif";

/** What Symon has ready when his page opens: his news, what needs the person, finished work and what is ahead. */
export function SymonBriefing({
  briefing,
  showCards,
  children,
}: {
  readonly briefing: EnvironmentSymonBriefing;
  /** False while the question on screen shows the cards itself, or once it is answered. */
  readonly showCards: boolean;
  /** What needs the person. */
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const locale = useLocale();

  return (
    <section aria-label={gt`Briefing`} className="@container flex flex-col gap-7">
      <div className="flex flex-col gap-2.5">
        <h2
          className={cn(
            serif,
            "text-3xl leading-tight tracking-tight text-balance @xl:text-4xl @xl:leading-tight",
          )}
        >
          {briefing.headline}
        </h2>
        {briefing.summary ? (
          <p
            className={cn(serif, "max-w-xl text-lg leading-normal text-foreground/80 text-pretty")}
          >
            {briefing.summary}
          </p>
        ) : null}
      </div>
      {children}
      {showCards && briefing.cards.length > 0 ? (
        <div className="flex gap-2 @xl:gap-3">
          {briefing.cards.map((card) => (
            <SymonCard key={card.title} card={card} />
          ))}
        </div>
      ) : null}
      {briefing.comingUp.length > 0 ? (
        <div className="flex flex-col gap-3.5">
          <h3 className="text-xs font-semibold text-primary">{gt`Coming up`}</h3>
          <ul className="grid gap-x-10 gap-y-3.5 @xl:grid-cols-2">
            {briefing.comingUp.map((item) => (
              <li key={`${item.date} ${item.title}`} className="flex gap-2.5">
                <span className="w-14 shrink-0 text-sm leading-snug text-muted-foreground tabular-nums">
                  {symonBriefingDay(item.date, locale)}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-sm leading-snug">{item.title}</div>
                  {item.detail ? (
                    <div className="text-xs leading-snug text-muted-foreground">{item.detail}</div>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {briefing.remembered ? (
        <p className={cn(serif, "max-w-lg leading-normal text-muted-foreground italic")}>
          {briefing.remembered}
        </p>
      ) : null}
    </section>
  );
}
