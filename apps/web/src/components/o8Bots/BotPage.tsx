import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@oper8/client-runtime/environment";
import type { O8BotPage } from "@oper8/client-runtime/state/o8-bot-page";
import type { O8Need } from "@oper8/client-runtime/state/o8-needs-you";
import type { EnvironmentId, ThreadId } from "@oper8/contracts/baseSchemas";
import type { O8Bot, O8BotId, O8BotMemory, O8BotRun } from "@oper8/contracts/o8Bots";
import type { ScheduledTask } from "@oper8/contracts/scheduledTask";
import { part, plural, T, useGT, useMessages, Var } from "gt-react";
import {
  CheckIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  PlayIcon,
  Settings2Icon,
} from "lucide-react";
import { type ReactNode, useEffect, useId, useState, useSyncExternalStore } from "react";

import { isElectron } from "../../env";
import { useClientSettings } from "../../hooks/useSettings";
import { useMarkThreadVisited } from "../../hooks/useThreadActions";
import { getDocumentActivity, subscribeDocumentActivity } from "../../lib/documentActivity";
import { cn } from "../../lib/utils";
import { useThreadShell } from "../../state/entities";
import { o8BotPageAtom } from "../../state/o8BotPage";
import { o8Bots } from "../../state/o8Bots";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import ChatMarkdown from "../ChatMarkdown";
import { NeedBody } from "../o8NeedsYou/NeedBody";
import { useNeedText } from "../o8NeedsYou/needText";
import { useNeedOpens } from "../o8NeedsYou/useNeedOpens";
import { useWorked } from "../o8/useWorked";
import { ScheduledRelativeLabel } from "../settings/ScheduledRelativeLabel";
import { scheduleLabel } from "../settings/scheduledTasksSettings.logic";
import { RelativeTimeLabel } from "../sidebar/SidebarThreadRow";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { ScrollArea } from "../ui/scroll-area";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { SidebarInset } from "../ui/sidebar";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { openBotDialog } from "./botDialogStore";

type OpenThread = (threadId: ThreadId) => void;

function Section(props: {
  readonly title: string;
  readonly aside?: ReactNode;
  readonly children: ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id={id} className="shrink-0 text-xs font-medium text-muted-foreground">
          {props.title}
        </h2>
        {props.aside}
      </div>
      {props.children}
    </section>
  );
}

const Quiet = (props: { readonly children: ReactNode }) => (
  <p className="text-sm leading-5 text-muted-foreground">{props.children}</p>
);

function Card(props: {
  readonly title: string;
  readonly why: string;
  readonly children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-border bg-popover/70 p-4">
      <div className="flex flex-col gap-0.5">
        <h3 className="text-sm leading-5 font-medium break-words" dir="auto">
          {props.title}
        </h3>
        <p className="text-xs leading-4 text-muted-foreground">{props.why}</p>
      </div>
      {props.children}
    </div>
  );
}

function NeedCard(props: { readonly need: O8Need }) {
  const { title, why } = useNeedText(props.need);
  const opens = useNeedOpens();
  return (
    <Card title={title} why={why}>
      <NeedBody need={props.need} onDone={() => {}} {...opens} />
    </Card>
  );
}

/** What a run ended with when it has no result: what it says is missing, and its chat. */
function StuckCard(props: { readonly run: O8BotRun; readonly onOpenThread: OpenThread }) {
  const gt = useGT();
  const { run } = props;
  return (
    <Card
      title={run.title}
      why={
        run.status === "needs_you"
          ? gt`It needs something from you`
          : run.status === "blocked"
            ? gt`Something outside stops it`
            : gt`It stopped before it was done`
      }
    >
      {run.summary ? (
        <ChatMarkdown
          text={run.summary.replace(/^(needs you|blocked):\s*/i, "")}
          cwd={undefined}
          className="text-sm"
        />
      ) : null}
      <div className="-ml-2.5">
        <Button size="sm" variant="ghost-muted" onClick={() => props.onOpenThread(run.runThreadId)}>
          <T>Open the chat</T>
        </Button>
      </div>
    </Card>
  );
}

function StartedBy(props: { readonly environmentId: EnvironmentId; readonly run: O8BotRun }) {
  const gt = useGT();
  const { startedBy, startedFrom } = props.run;
  const from = useThreadShell(
    startedFrom === undefined ? null : scopeThreadRef(props.environmentId, startedFrom),
  );
  switch (startedBy) {
    case "person":
      return gt`You asked`;
    case "schedule":
      return gt`Started by its schedule`;
    case "chat":
      return from === null ? gt`Asked from a chat` : gt`Asked from “${{ chat: from.title }}”`;
    case "call":
      return gt`You asked on a call`;
    default:
      return gt`It started this itself`;
  }
}

function RunRow(props: {
  readonly environmentId: EnvironmentId;
  readonly run: O8BotRun;
  readonly onOpenThread: OpenThread;
}) {
  const { run } = props;
  const running = run.status === "running";
  return (
    <li className="flex items-start gap-3 py-1.5">
      <span aria-hidden className="flex h-5 w-3.5 shrink-0 items-center justify-center">
        {running ? (
          <span className="size-1.5 rounded-full bg-primary" />
        ) : run.status === "completed" ? (
          <CheckIcon className="size-3.5 text-success-foreground" />
        ) : (
          <CircleAlertIcon className="size-3.5 text-muted-foreground" />
        )}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="line-clamp-2 text-sm leading-5 break-words" dir="auto">
          {run.title}
        </span>
        <span className="text-xs leading-4 text-muted-foreground">
          <StartedBy environmentId={props.environmentId} run={run} />
          {" · "}
          <RelativeTimeLabel timestamp={running ? run.createdAt : run.updatedAt} />
          {run.status === "failed" ? (
            <>
              {" · "}
              {run.stopped === true ? <T>you stopped it</T> : <T>did not finish</T>}
            </>
          ) : null}
        </span>
      </span>
      <Button size="xs" variant="ghost-muted" onClick={() => props.onOpenThread(run.runThreadId)}>
        {running ? <T>Watch</T> : <T>See it</T>}
      </Button>
    </li>
  );
}

function Schedule(props: {
  readonly environmentId: EnvironmentId;
  readonly bot: O8Bot;
  readonly tasks: ReadonlyArray<ScheduledTask>;
}) {
  const { environmentId } = props;
  const gt = useGT();
  const m = useMessages();
  const worked = useWorked();
  const allowed = useAtomValue(serverEnvironment.runScheduledTaskNow.permissionAtom(environmentId));
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const live = useEnvironmentQuery(
    serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
    m,
  );
  const setEnabled = useAtomCommand(serverEnvironment.setScheduledTaskEnabled, {
    reportFailure: false,
  });
  const runNow = useAtomCommand(serverEnvironment.runScheduledTaskNow, { reportFailure: false });
  const [busy, setBusy] = useState<string | null>(null);
  const doing = async (id: string, work: () => Promise<unknown>) => {
    setBusy(id);
    await work();
    setBusy(null);
  };
  if (props.tasks.length === 0) {
    return (
      <Quiet>
        <T>
          Nothing yet. Tell <Var>{props.bot.name}</Var> what to do and how often, such as every
          morning at 7.
        </T>
      </Quiet>
    );
  }
  return (
    <ul className="flex flex-col">
      {props.tasks.map((task) => (
        <li key={task.id} className="flex items-start gap-2 py-1.5">
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="text-sm leading-5 break-words" dir="auto">
              {task.title}
            </span>
            <span className="text-xs leading-4 text-muted-foreground">
              {scheduleLabel(
                task.schedule,
                timestampFormat,
                live.data?.timeZone,
                task.nextRunAt,
                m,
              )}
              {task.enabled && task.nextRunAt !== null ? (
                <>
                  {" · "}
                  <T>
                    next <ScheduledRelativeLabel value={task.nextRunAt} />
                  </T>
                </>
              ) : null}
            </span>
          </span>
          {task.schedule.type === "webhook" ? null : (
            <SharedTooltipTrigger
              render={
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={gt`Run ${{ title: task.title }} now`}
                  disabled={!allowed || busy !== null || task.lastRunStatus === "running"}
                  onClick={() =>
                    void doing(task.id, async () =>
                      worked(
                        gt`Could not start it`,
                        await runNow({ environmentId, input: { id: task.id } }),
                      ),
                    )
                  }
                >
                  <PlayIcon />
                </Button>
              }
              label={<T>Run now</T>}
            />
          )}
          <Switch
            className="mt-0.5"
            checked={task.enabled}
            disabled={!allowed || busy !== null}
            aria-label={task.title}
            onCheckedChange={(enabled) =>
              void doing(task.id, async () =>
                worked(
                  gt`Could not change its schedule`,
                  await setEnabled({ environmentId, input: { id: task.id, enabled } }),
                ),
              )
            }
          />
        </li>
      ))}
    </ul>
  );
}

function Memories(props: {
  readonly environmentId: EnvironmentId;
  readonly bot: O8Bot;
  readonly memories: ReadonlyArray<O8BotMemory>;
}) {
  const { environmentId, bot } = props;
  const gt = useGT();
  const worked = useWorked();
  const allowed = useAtomValue(o8Bots.deleteMemory.permissionAtom(environmentId));
  const remove = useAtomCommand(o8Bots.deleteMemory, { reportFailure: false });
  const upsert = useAtomCommand(o8Bots.upsertMemory, { reportFailure: false });
  /** What was forgotten here stays in its place, to be taken back until the page is left. */
  const [forgotten, setForgotten] = useState<ReadonlyArray<O8BotMemory>>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [fact, setFact] = useState("");
  const gone = forgotten.filter(({ id }) => !props.memories.some((memory) => memory.id === id));
  const shown = [...props.memories, ...gone];

  const forget = async (memory: O8BotMemory) => {
    setBusy(memory.id);
    const result = await remove({ environmentId, input: { botId: bot.id, id: memory.id } });
    setBusy(null);
    if (worked(gt`Could not forget it`, result))
      setForgotten((all) => [...all.filter(({ id }) => id !== memory.id), memory]);
  };
  const takeBack = async ({ id, owner, text }: O8BotMemory) => {
    setBusy(id);
    const result = await upsert({ environmentId, input: { botId: bot.id, id, owner, text } });
    setBusy(null);
    if (worked(gt`Could not bring it back`, result))
      setForgotten((all) => all.filter((memory) => memory.id !== id));
  };

  const add = async () => {
    const text = fact.trim();
    if (text === "" || busy !== null) return;
    setBusy("new");
    const result = await upsert({ environmentId, input: { botId: bot.id, text } });
    setBusy(null);
    if (worked(gt`Could not save it`, result)) setFact("");
  };

  if (bot.memoryMode === "managed_by_agent") {
    return (
      <Quiet>
        <T>It keeps its own memory, outside oper8.</T>
      </Quiet>
    );
  }
  return (
    <div className="flex flex-col gap-1.5">
      <ul className="flex flex-col">
        {shown.map((memory) => {
          const isGone = gone.includes(memory);
          return (
            <li key={memory.id} className="flex items-start gap-2 py-1.5">
              <span className={cn("flex min-w-0 flex-1 flex-col", isGone && "opacity-45")}>
                <span className="text-sm leading-5 break-words" dir="auto">
                  {memory.text}
                </span>
                <span className="text-xs leading-4 text-muted-foreground">
                  {memory.owner === "user" ? (
                    <T>You said this</T>
                  ) : (
                    <T>
                      <Var>{bot.name}</Var> noticed
                    </T>
                  )}
                </span>
              </span>
              <Button
                size="xs"
                variant="ghost-muted"
                disabled={!allowed || busy !== null}
                onClick={() => void (isGone ? takeBack(memory) : forget(memory))}
              >
                {isGone ? <T>Undo</T> : <T>Forget</T>}
              </Button>
            </li>
          );
        })}
      </ul>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void add();
        }}
      >
        <Input
          size="sm"
          aria-label={gt`Something it should remember`}
          placeholder={gt`Something it should remember`}
          value={fact}
          disabled={!allowed}
          readOnly={busy === "new"}
          onChange={(event) => setFact(event.currentTarget.value)}
        />
      </form>
    </div>
  );
}

function AskBox(props: { readonly environmentId: EnvironmentId; readonly bot: O8Bot }) {
  const { environmentId, bot } = props;
  const gt = useGT();
  const worked = useWorked();
  const allowed = useAtomValue(o8Bots.ask.permissionAtom(environmentId));
  const ask = useAtomCommand(o8Bots.ask, { reportFailure: false });
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const words = text.trim();
  const label = gt`Give ${{ name: bot.name }} something to do`;
  const send = async () => {
    if (words === "" || sending || !allowed) return;
    setSending(true);
    const result = await ask({ environmentId, input: { botId: bot.id, text: words } });
    setSending(false);
    if (worked(gt`Could not send it to ${{ name: bot.name }}`, result)) setText("");
  };
  return (
    <form
      className="flex items-end gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      <Textarea
        rows={1}
        style={{ resize: "none" }}
        aria-label={label}
        placeholder={label}
        value={text}
        disabled={!allowed}
        readOnly={sending}
        onChange={(event) => setText(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
          event.preventDefault();
          void send();
        }}
      />
      <Button type="submit" disabled={!allowed || sending || words === ""}>
        <T>Send</T>
      </Button>
    </form>
  );
}

/** Reading what a bot did here counts as reading it in its chats. */
function useCountsAsSeen(environmentId: EnvironmentId, { unseen }: O8BotPage) {
  const markVisited = useMarkThreadVisited();
  const { visible, focused } = useSyncExternalStore(subscribeDocumentActivity, getDocumentActivity);
  const looking = visible && focused;
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- the server keeps what was seen, and being on the screen is what makes it so
  useEffect(() => {
    if (!looking) return;
    for (const { threadId, at } of unseen) markVisited({ environmentId, threadId }, at);
  }, [environmentId, looking, markVisited, unseen]);
}

function Shown(props: { readonly environmentId: EnvironmentId; readonly page: O8BotPage }) {
  const { environmentId, page } = props;
  const { bot, needs, stuck, working, talking, report, earlier } = page;
  useCountsAsSeen(environmentId, page);
  const gt = useGT();
  const { onOpenThread } = useNeedOpens();
  const openThread: OpenThread = (threadId) => onOpenThread(environmentId, threadId);
  const [earlierOpen, setEarlierOpen] = useState(false);
  const idle = working.length === 0 && !talking;
  return (
    <>
      <ScrollArea scrollFade className="min-h-0 flex-1">
        <div className="@container mx-auto flex w-full max-w-4xl flex-col gap-8 px-6 pt-6 pb-8">
          <header className="flex items-start gap-3">
            <span
              aria-hidden
              className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary text-sm font-semibold text-primary-foreground"
            >
              {bot.avatar.glyph.slice(0, 2)}
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <h1 className="text-xl leading-6 tracking-tight" dir="auto">
                {bot.name}
              </h1>
              <p className="text-sm leading-5 text-muted-foreground" dir="auto">
                {bot.about || `@${bot.handle}`}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <Button size="sm" variant="outline" onClick={() => openThread(bot.threadId)}>
                <T>Open its chat</T>
              </Button>
              <SharedTooltipTrigger
                render={
                  <Button
                    size="icon-sm"
                    variant="ghost-muted"
                    aria-label={gt`Bot settings`}
                    onClick={() => openBotDialog(bot)}
                  >
                    <Settings2Icon />
                  </Button>
                }
                label={<T>Bot settings</T>}
              />
            </div>
          </header>
          <div className="grid grid-cols-1 gap-x-10 gap-y-8 @2xl:grid-cols-[minmax(0,1fr)_minmax(0,16rem)]">
            <div className="flex min-w-0 flex-col gap-8">
              {needs.length + stuck.length === 0 ? null : (
                <Section title={gt`Needs you`}>
                  {needs.map((need) => (
                    <NeedCard key={need.key} need={need} />
                  ))}
                  {stuck.map((run) => (
                    <StuckCard key={run.id} run={run} onOpenThread={openThread} />
                  ))}
                </Section>
              )}
              <Section title={gt`Working on`}>
                {idle ? (
                  <Quiet>
                    <T>Nothing right now.</T>
                  </Quiet>
                ) : (
                  <ul className="flex flex-col">
                    {talking ? (
                      <li className="flex items-center gap-3 py-1.5">
                        <span aria-hidden className="flex w-3.5 shrink-0 justify-center">
                          <span className="size-1.5 rounded-full bg-primary" />
                        </span>
                        <span className="min-w-0 flex-1 text-sm leading-5">
                          <T>Answering in its chat</T>
                        </span>
                        <Button
                          size="xs"
                          variant="ghost-muted"
                          onClick={() => openThread(bot.threadId)}
                        >
                          <T>Watch</T>
                        </Button>
                      </li>
                    ) : null}
                    {working.map((run) => (
                      <RunRow
                        key={run.id}
                        environmentId={environmentId}
                        run={run}
                        onOpenThread={openThread}
                      />
                    ))}
                  </ul>
                )}
              </Section>
              {report === null ? null : (
                <Section
                  title={gt`Latest report`}
                  aside={
                    <span className="flex min-w-0 items-baseline gap-1 text-xs text-muted-foreground">
                      <span className="truncate" dir="auto">
                        {report.run.title}
                      </span>
                      <span className="shrink-0">
                        {" · "}
                        <RelativeTimeLabel timestamp={report.run.updatedAt} />
                      </span>
                    </span>
                  }
                >
                  <div className="flex flex-col gap-2 rounded-xl border border-border bg-card p-4">
                    <ChatMarkdown
                      text={report.text}
                      cwd={undefined}
                      environmentId={environmentId}
                      imageThreadRef={{ environmentId, threadId: report.run.runThreadId }}
                      className="text-sm"
                    />
                    <div className="-mb-1.5 -ml-2.5">
                      <Button
                        size="sm"
                        variant="ghost-muted"
                        onClick={() => openThread(report.run.runThreadId)}
                      >
                        <T>See how it got there</T>
                      </Button>
                    </div>
                  </div>
                </Section>
              )}
              {earlier.length === 0 ? null : (
                <section className="flex flex-col gap-1">
                  <button
                    type="button"
                    aria-expanded={earlierOpen}
                    className="flex w-fit cursor-pointer items-center gap-1 rounded-sm text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                    onClick={() => setEarlierOpen((open) => !open)}
                  >
                    {gt`${plural(
                      { count: earlier.length },
                      {
                        one: part`Earlier this week, ${{ count: earlier.length }}`,
                        other: part`Earlier this week, ${{ count: earlier.length }}`,
                      },
                    )}`}
                    <ChevronRightIcon
                      aria-hidden
                      className={cn("size-3 transition-transform", earlierOpen && "rotate-90")}
                    />
                  </button>
                  {earlierOpen ? (
                    <ul className="flex flex-col">
                      {earlier.map((run) => (
                        <RunRow
                          key={run.id}
                          environmentId={environmentId}
                          run={run}
                          onOpenThread={openThread}
                        />
                      ))}
                    </ul>
                  ) : null}
                </section>
              )}
            </div>
            <div className="flex min-w-0 flex-col gap-8">
              <Section title={gt`On a schedule`}>
                <Schedule environmentId={environmentId} bot={bot} tasks={page.schedule} />
              </Section>
              <Section title={gt`What it remembers`}>
                <Memories environmentId={environmentId} bot={bot} memories={page.memories} />
              </Section>
            </div>
          </div>
        </div>
      </ScrollArea>
      <div className="mx-auto w-full max-w-4xl px-6 pt-2 pb-4">
        <AskBox environmentId={environmentId} bot={bot} />
      </div>
    </>
  );
}

/** Who a bot is, what it waits for, what it does and did, and what it keeps, on one page. */
export function BotPage(props: { readonly environmentId: EnvironmentId; readonly botId: O8BotId }) {
  const page = useAtomValue(o8BotPageAtom(props.environmentId)(props.botId));
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background text-foreground">
        <WorkspacePageHeader electron={isElectron} />
        {page === undefined ? null : page === null ? (
          <p className="m-auto px-6 pb-24 text-center text-sm text-muted-foreground">
            <T>This bot is no longer there.</T>
          </p>
        ) : (
          <Shown environmentId={props.environmentId} page={page} />
        )}
      </div>
    </SidebarInset>
  );
}
