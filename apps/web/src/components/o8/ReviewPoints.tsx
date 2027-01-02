import { type O8ReviewPoint, readO8Review } from "@oper8/client-runtime/o8-reviews";
import type { O8ReviewLoop, O8ReviewRound } from "@oper8/contracts/o8ReviewLoop";
import { part, plural, useGT } from "gt-react";
import {
  CheckIcon,
  ChevronDownIcon,
  CircleIcon,
  ClockIcon,
  type LucideIcon,
  MinusIcon,
  WrenchIcon,
} from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "~/lib/utils";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";

const MARK: Record<O8ReviewPoint["state"], { readonly Icon: LucideIcon; readonly look: string }> = {
  open: { Icon: CircleIcon, look: "text-warning-foreground" },
  fixing: { Icon: WrenchIcon, look: "text-muted-foreground" },
  checking: { Icon: ClockIcon, look: "text-muted-foreground" },
  fixed: { Icon: CheckIcon, look: "text-success-foreground" },
  settled: { Icon: CheckIcon, look: "text-success-foreground" },
  declined: { Icon: MinusIcon, look: "text-muted-foreground" },
};

function useStateWords() {
  const gt = useGT();
  return (state: O8ReviewPoint["state"]) => {
    switch (state) {
      case "open":
        return gt`Still open`;
      case "fixing":
        return gt`Being fixed`;
      case "checking":
        return gt`Being checked`;
      case "fixed":
        return gt`Fixed`;
      case "settled":
        return gt`Settled`;
      case "declined":
        return gt`Left as it is`;
    }
  };
}

type OpenFile = (file: string, line: number | undefined) => void;

/** A row that unfolds in place. */
function Fold(props: {
  readonly Icon: LucideIcon;
  readonly look: string;
  /** What the mark says, for who can't see it. */
  readonly markLabel?: string;
  readonly title: string;
  readonly quiet: boolean;
  readonly children: ReactNode;
}) {
  const { Icon } = props;
  return (
    <Collapsible>
      <CollapsibleTrigger className="group -mx-2 flex w-[calc(100%+--spacing(4))] gap-2 rounded-md px-2 py-1.5 text-left text-sm leading-5 outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
        <Icon aria-hidden className={cn("mt-0.75 size-3.5 shrink-0", props.look)} />
        <span
          dir="auto"
          className={cn(
            "min-w-0 flex-1 wrap-break-word",
            props.quiet ? "font-light text-muted-foreground" : null,
          )}
        >
          {props.markLabel === undefined ? null : (
            <span className="sr-only">{props.markLabel}: </span>
          )}
          {props.title}
        </span>
        <ChevronDownIcon
          aria-hidden
          className="mt-0.75 size-3.5 shrink-0 text-muted-foreground transition-transform duration-200 group-data-panel-open:rotate-180 motion-reduce:transition-none"
        />
      </CollapsibleTrigger>
      <CollapsiblePanel>
        <div className="ps-5.5">{props.children}</div>
      </CollapsiblePanel>
    </Collapsible>
  );
}

function PointRow(props: { readonly point: O8ReviewPoint; readonly onOpenFile: OpenFile }) {
  const { finding, fix, state } = props.point;
  const { file, line, rule } = finding;
  const gt = useGT();
  const { Icon, look } = MARK[state];
  const link = (path: string, at: number | undefined) => (
    <button
      type="button"
      className="cursor-pointer self-start font-mono text-2xs break-all underline-offset-2 hover:text-foreground hover:underline"
      onClick={() => props.onOpenFile(path, at)}
    >
      {at === undefined ? path : `${path}:${at}`}
    </button>
  );
  return (
    <Fold
      Icon={Icon}
      look={state === "open" && finding.severity === "minor" ? "text-muted-foreground" : look}
      markLabel={useStateWords()(state)}
      title={finding.title}
      quiet={state !== "open" && state !== "fixing"}
    >
      <div
        className="flex flex-col gap-1.5 pb-2.5 text-xs leading-4.5 font-light text-muted-foreground"
        dir="auto"
      >
        {finding.detail.trim() === "" ? null : <p>{finding.detail}</p>}
        {fix === undefined ? null : (
          <p>
            <span className="font-medium text-foreground">
              {fix.outcome === "fixed" ? gt`How it was fixed` : gt`Why it stays`}:
            </span>{" "}
            {fix.how}
          </p>
        )}
        {rule === undefined ? null : (
          <>
            <p>{gt`Your rule: “${{ rule: rule.quote }}”`}</p>
            {link(rule.source, undefined)}
          </>
        )}
        {file === undefined ? null : link(file, line)}
      </div>
    </Fold>
  );
}

function OwnerNote({ round }: { readonly round: O8ReviewRound }) {
  const gt = useGT();
  const note = round.sendBackNote?.trim() ?? "";
  return note === "" ? null : (
    <p className="py-1 text-xs font-light text-muted-foreground" dir="auto">
      {gt`You wrote: ${{ note }}`}
    </p>
  );
}

/** What the last round found, then one line for everything that is behind it. */
export function ReviewPoints(props: {
  readonly loop: O8ReviewLoop;
  readonly onOpenFile: OpenFile;
}) {
  const gt = useGT();
  const { now, earlier, earlierCount } = readO8Review(props.loop);
  const rowsOf = (points: ReadonlyArray<O8ReviewPoint>) =>
    points.map((point) => (
      <PointRow key={point.finding.id} point={point} onOpenFile={props.onOpenFile} />
    ));
  if ((now?.points.length ?? 0) === 0 && earlierCount === 0) return null;
  return (
    <div className="px-4 pb-2">
      {now === null ? null : (
        <>
          <OwnerNote round={now.round} />
          {rowsOf(now.points)}
        </>
      )}
      {earlierCount === 0 ? null : (
        <Fold
          Icon={CheckIcon}
          look="text-success-foreground"
          quiet
          title={gt`${plural(
            { count: earlierCount },
            {
              one: part`${{ count: earlierCount }} thing settled earlier`,
              other: part`${{ count: earlierCount }} things settled earlier`,
            },
          )}`}
        >
          {earlier.map(({ round, points }) =>
            points.length === 0 ? null : (
              <section key={round.round} className="pb-1">
                <p className="pt-1 text-2xs font-light text-muted-foreground">
                  {gt`Round ${{ round: round.round }}`}
                </p>
                <OwnerNote round={round} />
                {rowsOf(points)}
              </section>
            ),
          )}
        </Fold>
      )}
    </div>
  );
}
