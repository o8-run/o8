import { useAtomValue } from "@effect/atom-react";
import { o8BotFace, o8BotMood } from "@oper8/client-runtime/o8-bot-face";
import {
  o8ProjectChats,
  type O8ListedChat,
  type O8ProjectChats,
} from "@oper8/client-runtime/state/o8-project-chats";
import { groupIconFallbacks } from "@oper8/client-runtime/state/project-grouping";
import type { EnvironmentId } from "@oper8/contracts/baseSchemas";
import type { O8Bot } from "@oper8/contracts/o8Bots";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { InboxIcon, SearchIcon, SettingsIcon } from "lucide-react";
import { type ReactNode } from "react";

import { openCommandPalette } from "../../commandPaletteBus";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useSidebarProjectGroups } from "../../hooks/useSidebarProjectGroups";
import { cn } from "../../lib/utils";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { o8BotPageAtom } from "../../state/o8BotPage";
import { o8NeedsAtom } from "../../state/o8NeedsYou";
import { o8Symon } from "../../state/o8Symon";
import { useEnvironmentQuery } from "../../state/query";
import { environmentThreadShells } from "../../state/threads";
import { useUiStateStore } from "../../uiStateStore";
import { SymonMark } from "../o8/O8Wordmark";
import { BotFace } from "../o8Bots/BotFace";
import { useBots, useOpenBotPage, useWithoutBotChats } from "../o8Bots/useBots";
import { useNeedOpens } from "../o8NeedsYou/useNeedOpens";
import { ProjectFavicon } from "../ProjectFavicon";
import { ScheduledRelativeLabel } from "../settings/ScheduledRelativeLabel";
import { BotCard, CardBeside, ChatTime, NeedsCard, nextRunOf, ProjectCard } from "./EdgeBarCards";

type Group = ReturnType<typeof useSidebarProjectGroups>[number];
type Choose = (act: () => void) => void;

/** How many chats the card of a project lists, unless more than that are at work. */
const MOST_CHATS = 8;

const FADES = "transition-[translate,opacity] duration-200 ease-out starting:opacity-0";

function Row(props: {
  readonly id: string;
  readonly icon: ReactNode;
  readonly name: string;
  readonly aside?: ReactNode;
  readonly dot?: "bg-info" | "bg-warning" | undefined;
  readonly picked: string | null;
  readonly onClick: () => void;
}) {
  const picked = props.picked === props.id;
  return (
    <button
      type="button"
      data-o8-bar-row={props.id}
      data-picked={picked ? "" : undefined}
      className={cn(
        "flex h-9 w-full shrink-0 cursor-pointer items-center gap-2.5 rounded-lg pr-2 pl-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        picked && "bg-accent",
      )}
      onClick={props.onClick}
    >
      <span className="relative flex size-7 shrink-0 items-center justify-center">
        {props.icon}
        {props.dot ? (
          <span
            aria-hidden
            className={cn("absolute top-0 right-0 size-2 rounded-full", props.dot)}
          />
        ) : null}
      </span>
      <span className="min-w-0 flex-1 truncate text-sm font-medium" dir="auto">
        {props.name}
      </span>
      {props.aside ? (
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{props.aside}</span>
      ) : null}
    </button>
  );
}

const Heading = (props: { readonly children: ReactNode }) => (
  <h2 className="px-2 pt-3 pb-1 text-xs font-medium text-muted-foreground">{props.children}</h2>
);

function BotRow(props: {
  readonly environmentId: EnvironmentId;
  readonly bot: O8Bot;
  readonly picked: string | null;
  readonly onClick: () => void;
}) {
  const { environmentId, bot } = props;
  const page = useAtomValue(o8BotPageAtom(environmentId)(bot.id));
  const waits = page ? page.needs.length + page.stuck.length > 0 : false;
  const working = page ? page.working.length > 0 || page.talking : false;
  const next = page ? nextRunOf(page) : undefined;
  return (
    <Row
      id={`bot:${bot.id}`}
      icon={<BotFace face={o8BotFace(bot)} mood={o8BotMood(page)} className="size-7" />}
      name={bot.name}
      dot={waits ? "bg-warning" : working ? "bg-info" : undefined}
      aside={
        waits ? (
          page?.needs.length ? (
            <T>your yes</T>
          ) : (
            <T>needs you</T>
          )
        ) : working ? (
          <T>Working</T>
        ) : next ? (
          <ScheduledRelativeLabel value={next.nextRunAt} />
        ) : null
      }
      picked={props.picked}
      onClick={props.onClick}
    />
  );
}

/** What the bar shows. It is there only while the bar is, and so is every look at what it lists. */
export function EdgeBarContents(props: {
  readonly out: boolean;
  readonly row: string | null;
  readonly card: string | null;
  readonly onType: (on: boolean) => void;
  readonly onChoose: Choose;
}) {
  const { out, row, card, onChoose } = props;
  const gt = useGT();
  const navigate = useNavigate();
  const { onOpenThread } = useNeedOpens();
  const openBotPage = useOpenBotPage();
  const environmentId = usePrimaryEnvironmentId();
  const needs = useAtomValue(o8NeedsAtom);
  const unread =
    useEnvironmentQuery(environmentId === null ? null : o8Symon.live({ environmentId, input: {} }))
      .data?.unread ?? 0;
  const bots = useBots(environmentId);
  const excluded = useUiStateStore((store) => store.sidebarExcludedEnvironmentIds);
  const { working, earlier } = o8ProjectChats<Group>({
    groups: useSidebarProjectGroups(new Set(excluded)),
    shells: useAtomValue(environmentThreadShells.navigationThreadShellsAtom).filter(
      useWithoutBotChats(),
    ),
    now: `${useNowMinute()}:00.000Z`,
    most: MOST_CHATS,
  });

  const openChat = ({ thread }: O8ListedChat) =>
    onChoose(() => onOpenThread(thread.environmentId, thread.threadId));
  const openNeeds = () => onChoose(() => void navigate({ to: "/needs-you" }));
  const projectRow = ({ group, chats }: O8ProjectChats<Group>) => (
    <Row
      key={group.projectKey}
      id={`project:${group.projectKey}`}
      icon={
        <ProjectFavicon
          project={group}
          fallbackProjects={groupIconFallbacks(group.memberProjects, group)}
          className="size-5"
        />
      }
      name={group.displayName}
      dot={chats[0]!.working ? "bg-info" : undefined}
      aside={<ChatTime chat={chats[0]!} />}
      picked={row}
      onClick={() => openChat(chats[0]!)}
    />
  );

  const cardBot = bots.find((bot) => card === `bot:${bot.id}`);
  const cardProject = [...working, ...earlier].find(
    ({ group }) => card === `project:${group.projectKey}`,
  );
  const inCard =
    card === "needs"
      ? { name: gt`What needs you`, shows: <NeedsCard needs={needs} onOpen={openNeeds} /> }
      : cardBot && environmentId !== null
        ? {
            name: cardBot.name,
            shows: (
              <BotCard
                key={cardBot.id}
                environmentId={environmentId}
                bot={cardBot}
                onOpenThread={(threadId) => onChoose(() => onOpenThread(environmentId, threadId))}
                onType={props.onType}
              />
            ),
          }
        : cardProject
          ? {
              name: cardProject.group.displayName,
              shows: <ProjectCard chats={cardProject.chats} onOpen={openChat} />,
            }
          : null;

  return (
    <>
      <div
        data-o8-bar-rows=""
        inert={!out}
        className={cn(
          "dropdown-glass pointer-events-auto flex h-full w-58 flex-col rounded-2xl p-1.5 text-popover-foreground",
          FADES,
          "motion-safe:starting:-translate-x-14",
          !out && "opacity-0 motion-safe:-translate-x-14",
        )}
      >
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain">
          <Row
            id="search"
            icon={<SearchIcon aria-hidden className="size-4" />}
            name={gt`Search`}
            picked={row}
            onClick={() => onChoose(() => openCommandPalette())}
          />
          {environmentId === null ? null : (
            <Row
              id="symon"
              icon={<SymonMark aria-hidden className="size-5" />}
              name="Symon"
              aside={
                unread > 0 ? (
                  <span aria-label={gt`${{ count: unread }} unread from Symon`}>{unread}</span>
                ) : null
              }
              picked={row}
              onClick={() => onChoose(() => void navigate({ to: "/symon" }))}
            />
          )}
          <Row
            id="needs"
            icon={<InboxIcon aria-hidden className="size-4" />}
            name={gt`What needs you`}
            dot={needs.length > 0 ? "bg-warning" : undefined}
            aside={needs.length > 0 ? needs.length : null}
            picked={row}
            onClick={openNeeds}
          />
          {environmentId === null || bots.length === 0 ? null : (
            <>
              <Heading>
                <T>Bots</T>
              </Heading>
              {bots.map((bot) => (
                <BotRow
                  key={bot.id}
                  environmentId={environmentId}
                  bot={bot}
                  picked={row}
                  onClick={() => onChoose(() => openBotPage(environmentId, bot.id))}
                />
              ))}
            </>
          )}
          {working.length === 0 ? null : (
            <>
              <Heading>
                <T>Working</T>
              </Heading>
              {working.map(projectRow)}
            </>
          )}
          {earlier.length === 0 ? null : (
            <>
              <Heading>
                <T>Earlier</T>
              </Heading>
              {earlier.map(projectRow)}
            </>
          )}
        </div>
        <Row
          id="settings"
          icon={<SettingsIcon aria-hidden className="size-4" />}
          name={gt`Settings`}
          picked={row}
          onClick={() => onChoose(() => void navigate({ to: "/settings" }))}
        />
      </div>
      {inCard && card !== null ? (
        <CardBeside row={card} name={inCard.name} shown={out && row === card} className={FADES}>
          {inCard.shows}
        </CardBeside>
      ) : null}
    </>
  );
}
