import {
  answersO8StartPage,
  type O8Finished,
  type O8StartPage,
  type O8ToPickUp,
  type O8Working,
} from "@oper8/client-runtime/state/o8-start-page";
import { formatWorkingDurationLabel } from "@oper8/client-runtime/state/models";
import type { ScopedThreadRef } from "@oper8/contracts/environment";
import { T, useGT, useMessages } from "gt-react";
import { type ReactNode, useState } from "react";

import { useComposerDraftStore } from "../../composerDraftStore";
import { useMarkThreadVisited } from "../../hooks/useThreadActions";
import { useNowMinute } from "../../hooks/useNowMinute";
import { cn } from "../../lib/utils";
import { useProject, useServerConfigs } from "../../state/entities";
import { o8StartPage } from "../../state/o8StartPage";
import { useEnvironmentQuery } from "../../state/query";
import { RelativeTimeLabel } from "../sidebar/SidebarThreadRow";
import { Button } from "../ui/button";

const SHOWN = 5;
const STEPS_SHOWN = 3;

type OpenThread = (
  environmentId: ScopedThreadRef["environmentId"],
  threadId: ScopedThreadRef["threadId"],
) => void;

function Section<Entry extends { readonly key: string }>(props: {
  readonly title: ReactNode;
  readonly entries: ReadonlyArray<Entry>;
  readonly most: number;
  readonly aside?: ReactNode;
  readonly children: (entry: Entry) => ReactNode;
}) {
  const { entries, most } = props;
  const [all, setAll] = useState(false);
  if (entries.length === 0) return null;
  return (
    <section className="flex flex-col gap-1 pt-4">
      <div className="flex min-h-6 items-center justify-between gap-4 px-4">
        <h2 className="text-xs text-muted-foreground">{props.title}</h2>
        {props.aside}
      </div>
      <ul className="flex flex-col">
        {(all ? entries : entries.slice(0, most)).map(props.children)}
      </ul>
      {all || entries.length <= most ? null : (
        <div className="px-1.5">
          <Button size="sm" variant="ghost-muted" onClick={() => setAll(true)}>
            <T>Show older</T>
          </Button>
        </div>
      )}
    </section>
  );
}

function Row(props: {
  readonly dot: string;
  readonly title: string;
  readonly about: ReadonlyArray<string | null | undefined>;
  readonly aside: ReactNode;
  readonly onOpen: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        className="flex w-full cursor-pointer items-start gap-3 rounded-xl px-4 py-2 text-left outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        onClick={props.onOpen}
      >
        <span aria-hidden className="flex h-5 w-2 shrink-0 items-center justify-center">
          <span className={cn("size-1.5 rounded-full", props.dot)} />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="line-clamp-2 text-sm leading-5 break-words" dir="auto">
            {props.title}
          </span>
          <span className="truncate text-xs text-muted-foreground" dir="auto">
            {[...new Set(props.about)].filter(Boolean).join(" · ")}
          </span>
        </span>
        <span className="shrink-0 text-xs leading-5 text-muted-foreground tabular-nums">
          {props.aside}
        </span>
      </button>
    </li>
  );
}

function FinishedRow(props: { readonly done: O8Finished; readonly onOpen: OpenThread }) {
  const { done } = props;
  const { environmentId, thread, runId } = done;
  const gt = useGT();
  const project = useProject(done);
  const answers = answersO8StartPage(useServerConfigs().get(environmentId));
  const said = useEnvironmentQuery(
    answers && runId !== null && !done.failed
      ? o8StartPage.result({ environmentId, input: { threadId: thread.threadId, runId } })
      : null,
  ).data?.text;
  const chat = done.title || gt`Untitled thread`;
  return (
    <Row
      dot={done.failed ? "bg-destructive" : "bg-success"}
      title={done.failed ? gt`Stopped by an error: ${{ chat }}` : (said ?? chat)}
      about={[project?.title, said ? chat : null]}
      aside={<RelativeTimeLabel timestamp={done.at} />}
      onOpen={() => props.onOpen(thread.environmentId, thread.threadId)}
    />
  );
}

function WorkingRow(props: { readonly work: O8Working; readonly onOpen: OpenThread }) {
  const { work } = props;
  const gt = useGT();
  const m = useMessages();
  const project = useProject(work);
  const now = Date.parse(`${useNowMinute()}:00.000Z`);
  return (
    <Row
      dot="bg-info"
      title={work.title || gt`Untitled thread`}
      about={[project?.title]}
      aside={
        work.since === null
          ? null
          : // The clock moves by the minute, so nothing under one is counted.
            formatWorkingDurationLabel(Math.max(60_000, now - Date.parse(work.since)), m)
      }
      onOpen={() => props.onOpen(work.thread.environmentId, work.thread.threadId)}
    />
  );
}

function PickUpRow(props: { readonly next: O8ToPickUp; readonly onOpen: OpenThread }) {
  const { next } = props;
  const gt = useGT();
  const project = useProject(next);
  const open = () => props.onOpen(next.thread.environmentId, next.thread.threadId);
  const goOn = () => {
    const drafts = useComposerDraftStore.getState();
    // Words the owner left in that chat stay as they are.
    if (!drafts.getComposerDraft(next.thread)?.prompt.trim())
      drafts.setPrompt(next.thread, gt`Go on with: ${{ step: next.step }}`);
    open();
  };
  return (
    <li className="flex items-center gap-2 rounded-xl pr-4 hover:bg-accent/50">
      <button
        type="button"
        className="flex min-w-0 flex-1 cursor-pointer flex-col gap-0.5 rounded-xl py-2 pl-9 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        onClick={open}
      >
        <span className="line-clamp-2 text-sm leading-5 break-words" dir="auto">
          {next.step}
        </span>
        <span className="truncate text-xs text-muted-foreground" dir="auto">
          {[project?.title, next.title].filter(Boolean).join(" · ")}
        </span>
      </button>
      <Button size="sm" variant="outline" onClick={goOn}>
        <T>Continue</T>
      </Button>
    </li>
  );
}

/** What ended while the owner was away, what still runs, and what their briefs say comes next. */
export function StartLists(props: { readonly page: O8StartPage; readonly onOpen: OpenThread }) {
  const { finished, working, toPickUp } = props.page;
  const markSeen = useMarkThreadVisited();
  return (
    <>
      <Section
        title={<T>Finished, not seen yet</T>}
        entries={finished}
        most={SHOWN}
        aside={
          finished.length < 2 ? null : (
            <Button
              size="xs"
              variant="ghost-muted"
              onClick={() => {
                for (const { thread, at } of finished) markSeen(thread, at);
              }}
            >
              <T>Mark all as seen</T>
            </Button>
          )
        }
      >
        {(done) => <FinishedRow key={done.key} done={done} onOpen={props.onOpen} />}
      </Section>
      <Section title={<T>Working</T>} entries={working} most={SHOWN}>
        {(work) => <WorkingRow key={work.key} work={work} onOpen={props.onOpen} />}
      </Section>
      <Section
        title={<T>Pick up where you left off</T>}
        entries={toPickUp.slice(0, STEPS_SHOWN)}
        most={STEPS_SHOWN}
      >
        {(next) => <PickUpRow key={next.key} next={next} onOpen={props.onOpen} />}
      </Section>
    </>
  );
}
