import type { O8AskAction } from "@oper8/contracts/o8Ask";
import { T, useGT } from "gt-react";
import type { ReactNode } from "react";

import { cn } from "../../lib/utils";

function Fact(props: { readonly name: string; readonly children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{props.name}</dt>
      <dd className="min-w-0 break-words" dir="auto">
        {props.children}
      </dd>
    </>
  );
}

/** What a yes would do: the action, who sees it, and whether it can be taken back. */
export function AskFacts(props: {
  readonly action: O8AskAction;
  /** Where the title already stands above, it is not said twice. */
  readonly titled?: boolean;
}) {
  const { title, does, seenBy, undo, notChecked } = props.action;
  const gt = useGT();
  return (
    <div className="flex flex-col gap-2 text-sm leading-5">
      <div className="flex flex-col gap-0.5">
        {props.titled ? null : (
          <p className="font-medium break-words" dir="auto">
            {title}
          </p>
        )}
        <p className="break-words" dir="auto">
          {does}
        </p>
      </div>
      <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-1">
        <Fact name={gt`Seen by`}>{seenBy}</Fact>
        <Fact name={gt`Undo`}>
          <span
            className={cn(
              "font-medium",
              undo.possible ? "text-success-foreground" : "text-destructive-foreground",
            )}
          >
            {undo.possible ? <T>Yes.</T> : <T>No.</T>}
          </span>{" "}
          {undo.how}
        </Fact>
        {notChecked === null ? null : <Fact name={gt`Not checked`}>{notChecked}</Fact>}
      </dl>
    </div>
  );
}
