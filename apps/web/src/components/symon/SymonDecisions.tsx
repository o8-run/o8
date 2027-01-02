import type { EnvironmentSymonBriefing } from "@oper8/contracts/speech";
import { part, plural, T, useGT } from "gt-react";
import { ArrowDownIcon, CheckIcon } from "lucide-react";
import { type MouseEvent, useState } from "react";

import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import type { SymonDecision } from "./lastBriefing";
import { SymonCard } from "./SymonCard";

const NEXT_SHOWN = 3;

/** One answer as it reads in the conversation, under the question it belongs to. */
const answerTo = (title: string, answer: string) =>
  `${title}${/[?!.]$/.test(title) ? "" : "."} ${answer}`;

/** What needs the person, one at a time: he did the work, they give the answer. */
export function SymonDecisions(props: {
  readonly waiting: ReadonlyArray<SymonDecision>;
  readonly cards: EnvironmentSymonBriefing["cards"];
  /** The one on screen. */
  readonly now: SymonDecision | undefined;
  /** What they answered last in this visit. */
  readonly done: string | null;
  readonly onFirst: (title: string) => void;
  /** Sends `text` as their answer, which reads as `label` once it is given. */
  readonly onAnswer: (title: string, text: string, label: string) => void;
  /** They want to say it in their own words. */
  readonly onReply: (title: string) => void;
  /** Goes to what he wrote since; absent when there is nothing new below. */
  readonly onReadAnswer: (() => void) | undefined;
}) {
  const gt = useGT();
  const { waiting, now, done } = props;
  // By title, so an answer that failed to send comes back with their pick.
  const [picks, setPicks] = useState<Readonly<Record<string, number>>>({});
  if (!now && done === null) return null;
  const next = waiting.filter((item) => item !== now);

  return (
    <div data-symon-decisions={waiting.length} className="flex flex-col gap-4">
      <h3 className="text-xs font-semibold text-primary">
        {now
          ? gt`${plural({ count: waiting.length }, { one: part`${{ count: waiting.length }} thing needs you`, other: part`${{ count: waiting.length }} things need you` })}`
          : gt`Nothing needs you`}
      </h3>
      {now ? (
        <Decision
          key={now.title}
          decision={now}
          cards={now.fromCards ? props.cards : []}
          picked={picks[now.title] ?? 0}
          onPick={(index) => setPicks({ ...picks, [now.title]: index })}
          // After an answer the next question takes the keyboard, not the next button.
          focused={done !== null}
          onAnswer={(answer, label) =>
            props.onAnswer(now.title, answerTo(now.title, answer), label)
          }
          onReply={() => props.onReply(now.title)}
        />
      ) : null}
      {done !== null || next.length > 0 ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
          {done !== null ? (
            <span role="status" className="flex min-w-0 items-center gap-1.5">
              <CheckIcon aria-hidden className="size-3.5 shrink-0 text-success" />
              <span className="truncate">{done}</span>
            </span>
          ) : null}
          {props.onReadAnswer ? (
            <button
              type="button"
              onClick={props.onReadAnswer}
              className="flex cursor-pointer items-center gap-1.5 rounded-sm text-foreground outline-none hover:underline focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            >
              <ArrowDownIcon aria-hidden className="size-3.5 shrink-0" />
              <T>Symon answered</T>
            </button>
          ) : null}
          {next.length > 0 ? (
            <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
              <span>
                <T>Then</T>
              </span>
              {next.slice(0, NEXT_SHOWN).map(({ title }) => (
                <button
                  key={title}
                  type="button"
                  onClick={(event) => {
                    if (event.detail <= 1) props.onFirst(title);
                  }}
                  className="max-w-56 cursor-pointer truncate rounded-sm outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  {title}
                </button>
              ))}
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function Decision(props: {
  readonly decision: SymonDecision;
  readonly cards: EnvironmentSymonBriefing["cards"];
  readonly picked: number;
  readonly onPick: (index: number) => void;
  readonly focused: boolean;
  readonly onAnswer: (answer: string, label: string) => void;
  readonly onReply: () => void;
}) {
  const gt = useGT();
  const { decision, cards, picked } = props;
  const { title, detail, facts = [], yes } = decision;
  const choices = cards.length > 0 ? cards : (decision.choices ?? []);
  const pick = choices[picked];

  const send = (answer: string, label: string) => (event: MouseEvent) => {
    // The second half of a double-click lands on the question that just took this one's place.
    if (event.detail > 1) return;
    props.onAnswer(answer, label);
  };
  const goAhead = yes ?? gt`Done`;

  return (
    <div className="flex flex-col gap-4 opacity-100 transition-opacity duration-150 ease-out starting:opacity-0">
      <div className="flex flex-col gap-1">
        <h4
          ref={(heading) => {
            if (props.focused) heading?.focus({ preventScroll: true });
          }}
          tabIndex={-1}
          className="text-base leading-snug font-semibold text-balance outline-none"
        >
          {title}
        </h4>
        {detail ? (
          <p className="max-w-xl text-sm leading-snug text-muted-foreground text-pretty">
            {detail}
          </p>
        ) : null}
      </div>
      {facts.length > 0 ? (
        <ul className="flex flex-col gap-1.5">
          {facts.map((fact) => (
            <li key={fact} className="flex gap-2 text-sm leading-snug">
              <CheckIcon aria-hidden className="mt-0.5 size-3.5 shrink-0 text-success" />
              <span className="min-w-0">{fact}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {choices.length > 0 ? (
        <div
          role="group"
          aria-label={title}
          className={cards.length > 0 ? "flex gap-2 @xl:gap-3" : "flex max-w-xl flex-col gap-1.5"}
        >
          {choices.map((choice, index) =>
            cards.length > 0 ? (
              <SymonCard
                key={choice.title}
                card={choice}
                picked={index === picked}
                onPick={() => props.onPick(index)}
              />
            ) : (
              <button
                key={choice.title}
                type="button"
                aria-pressed={index === picked}
                onClick={() => props.onPick(index)}
                className={cn(
                  "flex cursor-pointer items-baseline justify-between gap-4 rounded-xl border px-3 py-2 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                  index === picked ? "border-primary bg-primary/8" : "hover:bg-accent/50",
                )}
              >
                <span className="min-w-0">{choice.title}</span>
                {choice.detail ? (
                  <span className="shrink-0 text-muted-foreground tabular-nums">
                    {choice.detail}
                  </span>
                ) : null}
              </button>
            ),
          )}
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          onClick={send(
            pick ? `${pick.title}. ${goAhead}.` : `${goAhead}.`,
            pick ? `${pick.title}, ${goAhead}` : `${title}: ${goAhead}`,
          )}
        >
          {goAhead}
        </Button>
        <Button variant="outline" onClick={props.onReply}>
          {yes ? gt`Change something` : gt`Reply`}
        </Button>
        <Button
          variant="ghost-muted"
          onClick={send(gt`Don't ask me about this again.`, gt`Won't ask again`)}
        >
          {gt`Don't ask again`}
        </Button>
      </div>
    </div>
  );
}
