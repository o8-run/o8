import { useAtomValue } from "@effect/atom-react";
import type { O8BotPage } from "@oper8/client-runtime/state/o8-bot-page";
import type { O8Need } from "@oper8/client-runtime/state/o8-needs-you";
import type { O8ListedChat } from "@oper8/client-runtime/state/o8-project-chats";
import { formatWorkingDurationLabel } from "@oper8/client-runtime/state/models";
import type { EnvironmentId, ThreadId } from "@oper8/contracts/baseSchemas";
import type { O8Bot } from "@oper8/contracts/o8Bots";
import { part, plural, T, useGT, useMessages, Var } from "gt-react";
import { type ReactNode, useLayoutEffect, useRef } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { observeResize } from "../../lib/observeResize";
import { cn } from "../../lib/utils";
import { o8BotPageAtom } from "../../state/o8BotPage";
import { useAskBot } from "../o8Bots/useAskBot";
import { useWhyStuck } from "../o8Bots/useBots";
import { useNeedText } from "../o8NeedsYou/needText";
import { ScheduledRelativeLabel } from "../settings/ScheduledRelativeLabel";
import { RelativeTimeLabel } from "../sidebar/SidebarThreadRow";
import { Button } from "../ui/button";
import { Textarea } from "../ui/textarea";

const MOST_NEEDS = 6;
const MOST_RESULTS = 3;

/** How long a chat has been at work, or when something last happened in it. */
export function ChatTime({ chat }: { readonly chat: O8ListedChat }) {
  const m = useMessages();
  const now = Date.parse(`${useNowMinute()}:00.000Z`);
  if (!chat.working) return <RelativeTimeLabel timestamp={chat.at} />;
  // The clock moves by the minute, so nothing under one is counted.
  return chat.at === null
    ? null
    : formatWorkingDurationLabel(Math.max(60_000, now - Date.parse(chat.at)), m);
}

/** What a bot does next by itself. */
export const nextRunOf = ({ schedule }: O8BotPage) =>
  schedule
    .filter((task) => task.enabled && task.nextRunAt !== null)
    .sort((left, right) => left.nextRunAt!.localeCompare(right.nextRunAt!))[0];

/** Holds a card level with its row, as far as the window lets it. */
export function CardBeside(props: {
  readonly row: string;
  readonly name: string;
  readonly shown: boolean;
  readonly className: string;
  readonly children: ReactNode;
}) {
  const { row, shown } = props;
  const ref = useRef<HTMLDivElement>(null);
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- where the row is and how tall the card is are only known once drawn
  useLayoutEffect(() => {
    const card = ref.current;
    const nav = card?.closest("nav");
    const at = nav?.querySelector(`[data-o8-bar-row="${CSS.escape(row)}"]`);
    if (!card || !nav || !at) return;
    const place = () => {
      const box = nav.getBoundingClientRect();
      const top = Math.min(
        at.getBoundingClientRect().top - box.top,
        box.height - card.offsetHeight,
      );
      card.style.top = `${Math.max(0, top)}px`;
    };
    place();
    return observeResize([card, nav], place);
  }, [row]);
  return (
    <div
      ref={ref}
      role="group"
      aria-label={props.name}
      data-o8-bar-card=""
      inert={!shown}
      className={cn(
        "absolute left-60 flex max-h-full w-64 max-w-[calc(100%-15rem)] flex-col before:absolute before:inset-y-0 before:-left-2 before:w-2",
        props.className,
        "motion-safe:starting:-translate-x-1.5",
        shown ? "pointer-events-auto" : "opacity-0 motion-safe:-translate-x-1.5",
      )}
    >
      <div className="dropdown-glass flex min-h-0 flex-col overflow-y-auto overscroll-contain rounded-2xl p-3 text-popover-foreground">
        <h3 className="text-sm font-semibold break-words" dir="auto">
          {props.name}
        </h3>
        {props.children}
      </div>
    </div>
  );
}

const About = (props: { readonly children: ReactNode }) => (
  <p className="mb-1.5 text-xs leading-4 break-words text-muted-foreground" dir="auto">
    {props.children}
  </p>
);

function Line(props: {
  readonly title: string;
  readonly about?: string;
  readonly aside?: ReactNode;
  readonly onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="-mx-1.5 flex shrink-0 cursor-pointer items-baseline gap-2 rounded-lg px-1.5 py-1.5 text-left outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      onClick={props.onClick}
    >
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm leading-5" dir="auto">
          {props.title}
        </span>
        {props.about ? (
          <span className="truncate text-xs text-muted-foreground" dir="auto">
            {props.about}
          </span>
        ) : null}
      </span>
      {props.aside ? (
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{props.aside}</span>
      ) : null}
    </button>
  );
}

function NeedLine(props: { readonly need: O8Need; readonly onOpen: () => void }) {
  const { title, why } = useNeedText(props.need);
  return <Line title={title} about={why} onClick={props.onOpen} />;
}

export function NeedsCard(props: {
  readonly needs: ReadonlyArray<O8Need>;
  readonly onOpen: () => void;
}) {
  const { needs } = props;
  const gt = useGT();
  return (
    <>
      <About>
        {needs.length === 0
          ? gt`Nothing needs you.`
          : gt`${plural(
              { count: needs.length },
              {
                one: part`${{ count: needs.length }} thing needs you.`,
                other: part`${{ count: needs.length }} things need you.`,
              },
            )}`}
      </About>
      {needs.slice(0, MOST_NEEDS).map((need) => (
        <NeedLine key={need.key} need={need} onOpen={props.onOpen} />
      ))}
    </>
  );
}

export function ProjectCard(props: {
  readonly chats: ReadonlyArray<O8ListedChat>;
  readonly onOpen: (chat: O8ListedChat) => void;
}) {
  const gt = useGT();
  const working = props.chats.filter((chat) => chat.working).length;
  return (
    <>
      <About>
        {working === 0
          ? gt`No chats at work`
          : gt`${plural(
              { count: working },
              {
                one: part`${{ count: working }} chat at work`,
                other: part`${{ count: working }} chats at work`,
              },
            )}`}
      </About>
      {props.chats.map((chat) => (
        <Line
          key={chat.key}
          title={chat.title || gt`Untitled thread`}
          aside={
            <span className={chat.working ? "text-info-foreground" : undefined}>
              <ChatTime chat={chat} />
            </span>
          }
          onClick={() => props.onOpen(chat)}
        />
      ))}
    </>
  );
}

function BotNow({ page }: { readonly page: O8BotPage }) {
  const gt = useGT();
  const whyStuck = useWhyStuck();
  const [stuck] = page.stuck;
  const [run] = page.working;
  const next = nextRunOf(page);
  if (page.needs.length > 0)
    return (
      <span className="text-warning-foreground">
        {gt`${plural(
          { count: page.needs.length },
          {
            one: part`${{ count: page.needs.length }} thing needs you.`,
            other: part`${{ count: page.needs.length }} things need you.`,
          },
        )}`}
      </span>
    );
  if (stuck) return <span className="text-warning-foreground">{whyStuck(stuck)}</span>;
  if (run) return gt`Working on “${{ title: run.title }}”`;
  if (page.talking) return gt`Working`;
  if (next)
    return (
      <T>
        Next: <Var>{next.title}</Var>, <ScheduledRelativeLabel value={next.nextRunAt} />
      </T>
    );
  return gt`Nothing planned.`;
}

export function BotCard(props: {
  readonly environmentId: EnvironmentId;
  readonly bot: O8Bot;
  readonly onOpenThread: (threadId: ThreadId) => void;
  readonly onType: (on: boolean) => void;
}) {
  const { bot } = props;
  const page = useAtomValue(o8BotPageAtom(props.environmentId)(bot.id));
  const { label, text, write, send, allowed, sending, ready } = useAskBot(props.environmentId, bot);
  const results = page
    ? [...page.stuck, ...(page.report ? [page.report.run] : []), ...page.earlier]
    : [];
  return (
    <>
      {bot.about ? <About>{bot.about}</About> : null}
      <About>{page ? <BotNow page={page} /> : null}</About>
      {results.slice(0, MOST_RESULTS).map((run) => (
        <Line
          key={run.id}
          title={run.title}
          aside={<RelativeTimeLabel timestamp={run.updatedAt} />}
          onClick={() => props.onOpenThread(run.runThreadId)}
        />
      ))}
      <form
        className="mt-1.5 flex flex-col items-end gap-1.5"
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
          onFocus={() => props.onType(true)}
          onBlur={() => props.onType(false)}
          onChange={(event) => write(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            void send();
          }}
        />
        {text === "" ? null : (
          <Button type="submit" size="xs" disabled={!ready}>
            <T>Send</T>
          </Button>
        )}
      </form>
    </>
  );
}
