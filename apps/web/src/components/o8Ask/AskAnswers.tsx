import { O8_ASK_ALLOW, o8AskIsHeld } from "@oper8/client-runtime/state/o8-ask-question";
import type { O8AskAction } from "@oper8/contracts/o8Ask";
import type { UserInputQuestion } from "@oper8/contracts/providerRuntime";

import type { Ref } from "react";

import { answerClassName, HoldAnswer } from "../ui/hold-button";
import { Kbd } from "../ui/kbd";
import { useAskWords } from "./askText";

/** The yes and the no side by side, below what scrolls: neither may hide while the other shows. */
export function AskAnswers(props: {
  readonly action: O8AskAction;
  readonly options: UserInputQuestion["options"];
  readonly labelledBy: string;
  readonly picked: string | undefined;
  readonly disabled: boolean;
  readonly shortcutPrefix: string;
  readonly onPick: (value: string) => void;
  readonly ref?: Ref<HTMLDivElement>;
}) {
  const words = useAskWords();
  return (
    <div
      ref={props.ref}
      role="group"
      aria-labelledby={props.labelledBy}
      className="grid grid-cols-2 gap-2 ps-6 pe-4 pt-2 pb-2.5 sm:ps-5.5"
    >
      {props.options.map((option, index) => {
        const value = option.value ?? option.label;
        const picked = props.picked === value;
        const shortcut = <Kbd>{`${props.shortcutPrefix}${index + 1}`}</Kbd>;
        if (option.label === O8_ASK_ALLOW && o8AskIsHeld(props.action)) {
          return (
            <HoldAnswer
              key={value}
              label={words.holdToAllow}
              question={words.allowQuestion(props.action)}
              disabled={props.disabled}
              picked={picked}
              onHeld={() => props.onPick(value)}
            >
              {shortcut}
            </HoldAnswer>
          );
        }
        return (
          <button
            key={value}
            type="button"
            aria-pressed={picked}
            disabled={props.disabled}
            className={answerClassName({ picked, stacked: false })}
            onClick={() => props.onPick(value)}
          >
            <span className="min-w-0 break-words" dir="auto">
              {words.answer(option.label)}
            </span>
            {shortcut}
          </button>
        );
      })}
    </div>
  );
}
