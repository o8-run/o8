import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@oper8/client-runtime/errors";
import { o8ChoiceSwitches, type O8ChoiceTaps } from "@oper8/client-runtime/state/o8-choices";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@oper8/client-runtime/state/runtime";
import type { RunId } from "@oper8/contracts/baseSchemas";
import type { ScopedThreadRef } from "@oper8/contracts/environment";
import type { O8Choice, O8ChoiceSet } from "@oper8/contracts/o8Choices";
import { T, useGT, useMessages } from "gt-react";
import { useId, useState } from "react";

import { cn } from "../../lib/utils";
import { o8Choices } from "../../state/o8Choices";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { stackedThreadToast, toastManager } from "../ui/toast";

/** The taste calls the agent made in this turn, under its answer. Nothing when it made none. */
export function TurnChoices(props: {
  readonly threadRef: ScopedThreadRef | null;
  readonly runId: RunId | null | undefined;
}) {
  const { threadRef, runId } = props;
  return threadRef === null || runId == null ? null : (
    <RunChoices threadRef={threadRef} runId={runId} />
  );
}

function RunChoices(props: { readonly threadRef: ScopedThreadRef; readonly runId: RunId }) {
  const { environmentId, threadId } = props.threadRef;
  const { data } = useEnvironmentQuery(o8Choices.live({ environmentId, input: { threadId } }));
  const set = data?.sets.find(({ runId }) => runId === props.runId);
  return set === undefined ? null : (
    <ChoiceList key={set.at} threadRef={props.threadRef} set={set} />
  );
}

function ChoiceList(props: { readonly threadRef: ScopedThreadRef; readonly set: O8ChoiceSet }) {
  const { threadRef, set } = props;
  const { environmentId, threadId } = threadRef;
  const gt = useGT();
  const m = useMessages();
  const allowed = useAtomValue(o8Choices.switch.permissionAtom(environmentId));
  const send = useAtomCommand(o8Choices.switch, { label: "oper8 switch choices" });
  const [taps, setTaps] = useState<O8ChoiceTaps>({});
  const [sending, setSending] = useState(false);
  const switches = o8ChoiceSwitches(set, taps);

  const onSwitch = async () => {
    setSending(true);
    const result = await send({ environmentId, input: { threadId, runId: set.runId, switches } });
    setSending(false);
    if (result._tag === "Success") return setTaps({});
    if (isAtomCommandInterrupted(result)) return;
    const error = squashAtomCommandFailure(result);
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: gt`Could not switch`,
        description: thrownErrorMessage(error, m) ?? String(error),
      }),
    );
  };

  return (
    <section
      data-slot="o8-choices"
      className="mt-3 flex flex-col gap-3 rounded-xl border border-border px-3.5 py-3"
    >
      <h4 className="text-xs/4 font-medium text-muted-foreground">
        <T>Choices made for you</T>
      </h4>
      {set.choices.map((choice) => (
        <ChoiceRow
          key={choice.title}
          choice={choice}
          chosen={taps[choice.title] ?? choice.now}
          disabled={!allowed || sending}
          onChoose={(option) => setTaps((before) => ({ ...before, [choice.title]: option }))}
        />
      ))}
      {switches.length === 0 ? null : (
        <div className="flex justify-end gap-1.5">
          <Button size="compact" variant="ghost" disabled={sending} onClick={() => setTaps({})}>
            <T>Cancel</T>
          </Button>
          <Button size="compact" disabled={sending} onClick={() => void onSwitch()}>
            {gt`Switch ${{ count: switches.length }}`}
          </Button>
        </div>
      )}
    </section>
  );
}

function ChoiceRow(props: {
  readonly choice: O8Choice;
  readonly chosen: string;
  readonly disabled: boolean;
  readonly onChoose: (option: string) => void;
}) {
  const { choice, chosen, disabled, onChoose } = props;
  const gt = useGT();
  const titleId = useId();
  const note = choice.now === choice.picked ? choice.why : gt`You switched this`;
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1.5">
      <div className="min-w-48 flex-1">
        <p id={titleId} dir="auto" className="text-sm/5 wrap-anywhere text-foreground">
          {choice.title}
        </p>
        {note === null ? null : (
          <p dir="auto" className="text-xs/4 text-pretty wrap-anywhere text-muted-foreground">
            {note}
          </p>
        )}
      </div>
      <div role="group" aria-labelledby={titleId} className="flex flex-wrap gap-1.5">
        {[choice.picked, ...choice.others].map((option) => (
          <button
            key={option}
            type="button"
            dir="auto"
            aria-pressed={option === chosen}
            disabled={disabled}
            className={cn(
              "min-h-7 cursor-pointer rounded-lg border px-2.5 py-1 text-start text-xs/4 wrap-anywhere outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:scale-[0.98] motion-safe:transition-transform disabled:cursor-default pointer-coarse:min-h-10",
              option === chosen
                ? "border-primary text-foreground"
                : "border-input text-muted-foreground enabled:hover:border-primary/60 enabled:hover:text-foreground",
            )}
            onClick={() => onChoose(option)}
          >
            {option}
          </button>
        ))}
      </div>
    </div>
  );
}
