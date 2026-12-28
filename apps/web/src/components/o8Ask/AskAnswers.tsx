import type { UserInputQuestion } from "@oper8/contracts/providerRuntime";

import { cn } from "../../lib/utils";
import { Kbd } from "../ui/kbd";
import { useAskWords } from "./askText";

/** The yes and the no side by side, below what scrolls: neither may hide while the other shows. */
export function AskAnswers(props: {
  readonly options: UserInputQuestion["options"];
  readonly labelledBy: string;
  readonly picked: string | undefined;
  readonly disabled: boolean;
  readonly shortcutPrefix: string;
  readonly onPick: (value: string) => void;
}) {
  const words = useAskWords();
  return (
    <div
      role="group"
      aria-labelledby={props.labelledBy}
      className="grid grid-cols-2 gap-2 ps-6 pe-4 pt-2 pb-2.5 sm:ps-5.5"
    >
      {props.options.map((option, index) => {
        const value = option.value ?? option.label;
        const picked = props.picked === value;
        return (
          <button
            key={value}
            type="button"
            aria-pressed={picked}
            disabled={props.disabled}
            className={cn(
              "flex min-w-0 cursor-pointer items-center justify-between gap-2 rounded-lg border bg-background py-1.5 pr-2 pl-3 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:scale-[0.98] motion-safe:transition-transform disabled:cursor-default disabled:opacity-60",
              picked ? "border-primary" : "border-input hover:border-primary/60",
            )}
            onClick={() => props.onPick(value)}
          >
            <span className="min-w-0 break-words" dir="auto">
              {words.answer(option.label)}
            </span>
            <Kbd>{`${props.shortcutPrefix}${index + 1}`}</Kbd>
          </button>
        );
      })}
    </div>
  );
}
