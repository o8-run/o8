import { type O8ReviewFact, o8ReviewFactKey } from "@oper8/client-runtime/o8-reviews";
import { part, plural, useGT } from "gt-react";
import { CheckIcon, CircleAlertIcon, ClockIcon } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "~/lib/utils";

const FACT: Record<
  O8ReviewFact["tone"],
  { readonly Icon: typeof CheckIcon; readonly look: string }
> = {
  good: { Icon: CheckIcon, look: "text-success-foreground" },
  waits: { Icon: ClockIcon, look: "text-warning-foreground" },
  bad: { Icon: CircleAlertIcon, look: "text-destructive-foreground" },
  small: { Icon: CircleAlertIcon, look: "text-muted-foreground" },
};

export function Fact(props: { readonly is: keyof typeof FACT; readonly children: ReactNode }) {
  const { Icon, look } = FACT[props.is];
  return (
    <li className="flex gap-2 text-sm leading-5">
      <Icon aria-hidden className={cn("mt-0.75 size-3.5 shrink-0", look)} />
      <span className="min-w-0 break-words" dir="auto">
        {props.children}
      </span>
    </li>
  );
}

/** A fact about a review in words. */
function useFactWords(reviewer: string) {
  const gt = useGT();
  return (fact: O8ReviewFact): string => {
    switch (fact.says) {
      case "test":
        switch (fact.outcome) {
          case null:
            return gt`Its test is still running`;
          case "passed":
            return gt`Its test passed on the newest version`;
          case "conflict":
            return gt`It conflicts with the newest version of the project`;
          case "timed-out":
            return gt`Its test did not finish in time`;
          case "could-not-run":
            return gt`Its test could not run here`;
          default:
            return gt`It did not pass its test`;
        }
      case "breaks-noticed":
        return gt`${plural(
          { count: fact.count },
          {
            one: part`Its tests caught a mistake made on purpose`,
            other: part`Its tests caught ${{ count: fact.count }} mistakes made on purpose`,
          },
        )}`;
      case "break-missed":
        return gt`Its tests missed a mistake made on purpose: ${{ what: fact.what }}`;
      case "found": {
        const { found, fixed } = fact;
        return found === 0
          ? gt`${{ reviewer }} found nothing to fix`
          : fixed === found
            ? gt`${plural(
                { count: found },
                {
                  one: part`${{ reviewer }} found ${{ count: found }} problem, and it is fixed`,
                  other: part`${{ reviewer }} found ${{ count: found }} problems, all fixed`,
                },
              )}`
            : gt`${plural(
                { count: found },
                {
                  one: part`${{ reviewer }} found ${{ count: found }} problem, ${{ fixed }} fixed`,
                  other: part`${{ reviewer }} found ${{ count: found }} problems, ${{ fixed }} fixed`,
                },
              )}`;
      }
      case "open":
        return fact.title;
      case "more-open":
        return gt`and ${{ count: fact.count }} more`;
      case "asked": {
        const met =
          fact.met === "partly" ? gt`Does part of what you asked` : gt`Does not do what you asked`;
        return fact.note === "" ? met : `${met}: ${fact.note}`;
      }
      case "repair": {
        const failed =
          fact.kind === "conflict"
            ? gt`Its author could not settle a conflict`
            : gt`Its author could not fix a failed check`;
        return fact.how === null ? failed : `${failed}: ${fact.how}`;
      }
      case "changed-since":
        return gt`It changed after this review`;
      case "reason":
        return fact.text;
    }
  };
}

/** What to know before deciding about a review, one line each. */
export function ReviewFacts(props: {
  readonly facts: ReadonlyArray<O8ReviewFact>;
  readonly reviewer: string | null;
  readonly className?: string;
}) {
  const gt = useGT();
  const words = useFactWords(props.reviewer ?? gt`The reviewer`);
  if (props.facts.length === 0) return null;
  return (
    <ul className={cn("flex flex-col gap-1.5", props.className)}>
      {props.facts.map((fact) => (
        <Fact key={o8ReviewFactKey(fact)} is={fact.tone}>
          {words(fact)}
          {fact.says !== "reason" || fact.details === "" ? null : (
            <span className="mt-0.5 line-clamp-3 text-xs leading-4 text-muted-foreground">
              {fact.details}
            </span>
          )}
        </Fact>
      ))}
    </ul>
  );
}
