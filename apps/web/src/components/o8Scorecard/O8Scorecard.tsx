import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, ProjectId } from "@oper8/contracts/baseSchemas";
import type {
  O8Scorecard as Scorecard,
  O8ScorecardChange,
  O8ScorecardCost,
  O8ScorecardModel,
} from "@oper8/contracts/o8Scorecard";
import { formatModelSlugName } from "@oper8/shared/model";
import { formatUsd } from "@oper8/shared/usageFormat";
import { useGT, useLocale } from "gt-react";
import { ArrowLeftIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { cn } from "~/lib/utils";
import { useProjects } from "../../state/entities";
import { useEnvironmentLabel } from "../../state/environments";
import { everyO8ReviewAtom } from "../../state/o8ReviewLoop";
import { o8Scorecard } from "../../state/o8Scorecard";
import { useEnvironmentQuery } from "../../state/query";
import type { ReviewOpens } from "../o8/O8ReviewsList";
import { Button } from "../ui/button";
import { ScrollArea } from "../ui/scroll-area";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { ScorecardChanges } from "./ScorecardChanges";
import { knownUsd, useScorecardWords } from "./scorecardWords";

const DAY_MS = 24 * 60 * 60_000;
const PERIODS = { week: 7, month: 30, all: null } as const;
type Period = keyof typeof PERIODS;

const sinceOf = (period: Period) => {
  const days = PERIODS[period];
  return days === null ? {} : { since: new Date(Date.now() - days * DAY_MS).toISOString() };
};

interface Scope {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
}
const keyOf = ({ environmentId, projectId }: Scope) => `${environmentId}|${projectId ?? ""}`;

/** The pull requests behind a number, and what the number was called. */
interface Behind {
  readonly title: string;
  readonly changes: ReadonlyArray<O8ScorecardChange>;
}

/** What the reviews caught and what the changes cost, in place of the list that opened it. */
export function O8Scorecard(props: ReviewOpens & { readonly onBack: () => void }) {
  const gt = useGT();
  const { reviews, isPending } = useAtomValue(everyO8ReviewAtom);
  const [period, setPeriod] = useState<{ readonly name: Period; readonly since?: string }>(() => ({
    name: "month",
    ...sinceOf("month"),
  }));
  const [picked, setPicked] = useState<Scope | null>(null);
  const [behind, setBehind] = useState<Behind | null>(null);

  const projectsOf = new Map<EnvironmentId, Set<ProjectId>>();
  for (const { environmentId, loop } of reviews) {
    projectsOf.set(
      environmentId,
      (projectsOf.get(environmentId) ?? new Set<ProjectId>()).add(loop.projectId),
    );
  }
  const scopes = [...projectsOf].flatMap(([environmentId, projectIds]): Scope[] => [
    ...(projectIds.size > 1 ? [{ environmentId, projectId: null }] : []),
    ...[...projectIds].map((projectId) => ({ environmentId, projectId })),
  ]);
  const scope = picked ?? scopes[0] ?? null;
  const { data, error } = useEnvironmentQuery(
    scope === null
      ? null
      : o8Scorecard.read({
          environmentId: scope.environmentId,
          input: {
            ...(scope.projectId === null ? {} : { projectId: scope.projectId }),
            ...(period.since === undefined ? {} : { since: period.since }),
          },
        }),
  );

  if (behind !== null && scope !== null) {
    return (
      <Page title={behind.title} back={gt`Scorecard`} onBack={() => setBehind(null)}>
        <ScorecardChanges environmentId={scope.environmentId} changes={behind.changes} {...props} />
      </Page>
    );
  }
  return (
    <Page title={gt`Scorecard`} back={gt`Reviews`} onBack={props.onBack}>
      {scope === null ? null : (
        <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 pt-1">
          <ScopePicker scopes={scopes} value={scope} onChange={setPicked} />
          <ToggleGroup
            aria-label={gt`Period`}
            value={[period.name]}
            onValueChange={([name]) => {
              if (name === "week" || name === "month" || name === "all")
                setPeriod({ name, ...sinceOf(name) });
            }}
          >
            <Toggle value="week">{gt`Week`}</Toggle>
            <Toggle value="month">{gt`Month`}</Toggle>
            <Toggle value="all">{gt`All`}</Toggle>
          </ToggleGroup>
        </div>
      )}
      {(scope === null && !isPending) || data?.changes.length === 0 ? (
        <Note>
          {scope === null || period.name === "all"
            ? gt`No pull request has been reviewed yet.`
            : gt`No pull request was reviewed in this time.`}
        </Note>
      ) : data !== null ? (
        <Figures card={data} onOpen={setBehind} />
      ) : (
        <Note>{error ?? gt`Adding it up`}</Note>
      )}
    </Page>
  );
}

function Page(props: {
  readonly title: string;
  readonly back: string;
  readonly onBack: () => void;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  return (
    <ScrollArea scrollFade className="min-h-0 flex-1">
      <div className="mx-auto max-w-xl px-1.5 pb-6">
        <div className="flex items-center gap-1 px-1 pb-1">
          <Button
            size="icon-sm"
            variant="ghost-muted"
            aria-label={gt`Back to ${{ page: props.back }}`}
            onClick={props.onBack}
          >
            <ArrowLeftIcon />
          </Button>
          <h3 className="min-w-0 text-base font-medium">{props.title}</h3>
        </div>
        {props.children}
      </div>
    </ScrollArea>
  );
}

const Note = (props: { readonly children: ReactNode }) => (
  <p className="px-2.5 pt-4 text-xs text-pretty text-muted-foreground">{props.children}</p>
);

function ScopePicker(props: {
  readonly scopes: ReadonlyArray<Scope>;
  readonly value: Scope;
  readonly onChange: (scope: Scope) => void;
}) {
  const gt = useGT();
  const projects = useProjects();
  const several = new Set(props.scopes.map(({ environmentId }) => environmentId)).size > 1;
  const labelOf = ({ environmentId, projectId }: Scope) =>
    projectId === null
      ? gt`All projects`
      : (projects.find(
          (project) => project.environmentId === environmentId && project.id === projectId,
        )?.title ?? gt`A removed project`);
  if (props.scopes.length === 1) {
    return <span className="min-w-0 truncate text-sm">{labelOf(props.value)}</span>;
  }
  return (
    <Select
      value={keyOf(props.value)}
      onValueChange={(key) => {
        const scope = props.scopes.find((candidate) => keyOf(candidate) === key);
        if (scope !== undefined) props.onChange(scope);
      }}
    >
      <SelectTrigger
        aria-label={gt`Project`}
        size="compact"
        variant="ghost"
        className="-ml-3 w-auto min-w-0"
      >
        <SelectValue>{labelOf(props.value)}</SelectValue>
      </SelectTrigger>
      <SelectPopup align="start" alignItemWithTrigger={false}>
        {props.scopes.map((scope) => (
          <SelectItem key={keyOf(scope)} value={keyOf(scope)}>
            {labelOf(scope)}
            {several ? <ComputerName environmentId={scope.environmentId} /> : null}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

const ComputerName = (props: { readonly environmentId: EnvironmentId }) => (
  <bdi className="text-muted-foreground"> · {useEnvironmentLabel(props.environmentId)}</bdi>
);

function Figures(props: { readonly card: Scorecard; readonly onOpen: (behind: Behind) => void }) {
  const { card, onOpen } = props;
  const { changes } = card;
  const gt = useGT();
  const locale = useLocale();
  const words = useScorecardWords();
  const usd = (value: number | null) => (value === null ? gt`Not known` : formatUsd(value, locale));
  const only = (keep: (change: O8ScorecardChange) => boolean) => changes.filter(keep);
  const serious = only((change) => change.serious);
  const merged = only((change) => change.merged);
  const slowest = merged.toSorted(
    (left, right) => (right.minutesToMerge ?? 0) - (left.minutesToMerge ?? 0),
  );
  const dearestBy = (usdOf: (change: O8ScorecardChange) => number) =>
    merged.toSorted((left, right) => usdOf(right) - usdOf(left));
  const dearest = dearestBy(knownUsd);
  const count = (title: string, list: ReadonlyArray<O8ScorecardChange>) => (
    <Figure title={title} value={String(list.length)} changes={list} onOpen={onOpen} />
  );
  return (
    <>
      <button
        type="button"
        className="mt-3 flex w-full cursor-pointer flex-col rounded-lg px-2.5 py-2 text-left hover:bg-accent/60"
        onClick={() => onOpen({ title: gt`Had a serious problem`, changes: serious })}
      >
        <span className="text-4xl font-medium tracking-tight">
          {gt`${{ count: serious.length }} of ${{ total: changes.length }}`}
        </span>
        <span className="mt-1 text-sm">{gt`pull requests had a serious problem the review caught`}</span>
        <Bar share={serious.length / changes.length} className="mt-3 h-1.5" />
        <PerSerious cost={card.usdPerSerious} />
      </button>

      <Section title={gt`How they went`}>
        {count(
          gt`Had something that must be fixed`,
          only((change) => change.mustFix),
        )}
        {count(
          gt`Merged on their own`,
          only((change) => change.mergedItself),
        )}
        {count(
          gt`Merged before the review was done`,
          only((change) => change.mergedEarly),
        )}
        <Figure
          title={gt`Usual time from review to merged`}
          value={words.minutes(card.usualMinutesToMerge)}
          changes={slowest}
          onOpen={onOpen}
        />
      </Section>

      <Section title={gt`What a merged change cost`}>
        <Figure
          title={gt`Usual cost`}
          value={usd(card.usualUsd)}
          changes={dearest}
          onOpen={onOpen}
        />
        <Figure
          title={gt`Usual cost of writing it`}
          value={usd(card.usualAuthorUsd)}
          changes={dearestBy((change) => change.author.usd ?? 0)}
          onOpen={onOpen}
        />
        <Figure
          title={gt`Usual cost of reviewing it`}
          value={usd(card.usualReviewerUsd)}
          changes={dearestBy((change) => change.reviewer.usd ?? 0)}
          onOpen={onOpen}
        />
        {dearest[0] === undefined ? null : (
          <Figure
            title={gt`Dearest`}
            value={words.cost(dearest[0])}
            changes={dearest.slice(0, 10)}
            onOpen={onOpen}
          />
        )}
      </Section>

      <Section title={gt`Usual cost by who reviewed`}>
        <Models
          models={card.reviewers}
          changesOf={(model) => only((change) => change.reviewerModel === model)}
          onOpen={onOpen}
        />
      </Section>
      <Section title={gt`Usual cost by who wrote it`}>
        <Models
          models={card.authors}
          changesOf={(model) => dearest.filter((change) => change.authorModel === model)}
          onOpen={onOpen}
        />
      </Section>

      <Note>
        {gt`Costs are list prices for the tokens used, not what a subscription charges. A chat's work counts toward the next pull request it opens, and a fix toward the one it fixed. Helper chats are left out.`}{" "}
        {gt`The whole cost is known for ${{ known: card.costed }} of ${{ merged: merged.length }} merged changes, and the usual costs come from those.`}
      </Note>
    </>
  );
}

function PerSerious(props: { readonly cost: O8ScorecardCost }) {
  const gt = useGT();
  const { usd, atLeast } = props.cost;
  const cost = formatUsd(usd ?? 0, useLocale());
  if (usd === null) return null;
  return (
    <span className="mt-2 text-xs text-muted-foreground">
      {atLeast
        ? gt`At least ${{ cost }} of reviewing for each one`
        : gt`${{ cost }} of reviewing for each one`}
    </span>
  );
}

const Section = (props: { readonly title: string; readonly children: ReactNode }) => (
  <section aria-label={props.title} className="flex flex-col">
    <h4 className="px-2.5 pt-5 pb-1 text-xs font-medium text-muted-foreground">{props.title}</h4>
    {props.children}
  </section>
);

function Figure(
  props: Behind & { readonly value: string; readonly onOpen: (behind: Behind) => void },
) {
  const { title, changes } = props;
  return (
    <button
      type="button"
      disabled={changes.length === 0}
      className="flex items-baseline justify-between gap-4 rounded-lg px-2.5 py-1.5 text-left text-sm enabled:cursor-pointer enabled:hover:bg-accent/60"
      onClick={() => props.onOpen({ title, changes })}
    >
      <span>{title}</span>
      <span className="shrink-0 font-medium tabular-nums">{props.value}</span>
    </button>
  );
}

/** A length out of the whole width, in the theme's one accent. */
const Bar = (props: { readonly share: number; readonly className: string }) => (
  <span
    aria-hidden
    className={cn("block w-full overflow-hidden rounded-full bg-foreground/8", props.className)}
  >
    <span
      className="block h-full rounded-full bg-primary"
      style={{ width: `${Math.min(1, props.share) * 100}%` }}
    />
  </span>
);

function Models(props: {
  readonly models: ReadonlyArray<O8ScorecardModel>;
  readonly changesOf: (model: string) => ReadonlyArray<O8ScorecardChange>;
  readonly onOpen: (behind: Behind) => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const most = Math.max(...props.models.map(({ usualUsd }) => usualUsd ?? 0));
  return props.models.map(({ model, changes, serious, mustFix, usualUsd }) => {
    const name = formatModelSlugName(model);
    const percent = (part: number) => Math.round((part / changes) * 100);
    return (
      <button
        key={model}
        type="button"
        className="flex cursor-pointer flex-col gap-1.5 rounded-lg px-2.5 py-2 text-left hover:bg-accent/60"
        onClick={() => props.onOpen({ title: name, changes: props.changesOf(model) })}
      >
        <span className="flex w-full items-baseline justify-between gap-4 text-sm">
          <span className="min-w-0 truncate" dir="ltr">
            {name}
          </span>
          <span className="shrink-0 font-medium tabular-nums">
            {usualUsd === null ? gt`Not known` : formatUsd(usualUsd, locale)}
          </span>
        </span>
        <Bar share={most === 0 ? 0 : (usualUsd ?? 0) / most} className="h-1" />
        <span className="text-xs text-muted-foreground">
          {gt`${{ count: changes }} reviewed · ${{ serious: percent(serious) }}% serious · ${{ mustFix: percent(mustFix) }}% must fix`}
        </span>
      </button>
    );
  });
}
