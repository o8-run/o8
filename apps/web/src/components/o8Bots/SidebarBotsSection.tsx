import { isScratchProject } from "@oper8/client-runtime/state/projects";
import type { O8Bot } from "@oper8/contracts/o8Bots";
import { T, useGT, useMessages } from "gt-react";
import { ChevronDownIcon, PlusIcon, Settings2Icon } from "lucide-react";
import { useState } from "react";

import { cn } from "~/lib/utils";
import { useProjects, useServerConfigs } from "../../state/entities";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { o8Bots } from "../../state/o8Bots";
import { useEnvironmentQuery } from "../../state/query";
import { SidebarGroup, useSidebar } from "../ui/sidebar";
import { BotDialog } from "./BotDialog";
import { LiveBotFace } from "./BotFace";
import { openBotDialog, setBotDialogOpen, useBotDialog } from "./botDialogStore";
import { useOpenBotPage, useShownBotId, useShownThreadId } from "./useBots";

export function SidebarBotsSection() {
  const gt = useGT();
  const m = useMessages();
  const openBotPage = useOpenBotPage();
  const shownBotId = useShownBotId();
  const shownThreadId = useShownThreadId();
  const isShown = (bot: O8Bot) => bot.id === shownBotId || bot.threadId === shownThreadId;
  const { isMobile, setOpenMobile } = useSidebar();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const serverConfigs = useServerConfigs();
  const projects = useProjects()
    .filter(
      (project) =>
        project.environmentId === primaryEnvironmentId &&
        project.isScratch !== true &&
        !isScratchProject(project, serverConfigs.get(project.environmentId)?.scratchWorkspaceRoot),
    )
    .toSorted((left, right) => left.title.localeCompare(right.title));

  const stateResult = useEnvironmentQuery(
    primaryEnvironmentId !== null
      ? o8Bots.live({ environmentId: primaryEnvironmentId, input: {} })
      : null,
    m,
  );
  const state = stateResult.data;
  const activeBots = (state?.bots ?? []).filter((bot) => bot.archivedAt === null);
  const activeRunsByBot = new Set(
    (state?.runs ?? []).filter((run) => run.status === "running").map((run) => run.botId),
  );

  const [collapsed, setCollapsed] = useState(false);
  const { open: dialogOpen, bot: editingBot } = useBotDialog();

  if (primaryEnvironmentId === null) return null;

  const dialog = dialogOpen ? (
    <BotDialog
      key={editingBot?.id ?? "new"}
      open={dialogOpen}
      onOpenChange={setBotDialogOpen}
      environmentId={primaryEnvironmentId}
      projects={projects}
      bot={editingBot}
      onCreated={(bot) => openBotPage(primaryEnvironmentId, bot.id)}
    />
  ) : null;
  // Symon is the one bot until the person makes another, from the command palette.
  if (activeBots.length === 0) return dialog;

  return (
    <SidebarGroup className="shrink-0">
      <div className="flex items-center justify-between px-2 py-1">
        <button
          type="button"
          className="flex items-center gap-1 text-2xs font-medium text-muted-foreground hover:text-foreground"
          onClick={() => setCollapsed((value) => !value)}
        >
          <ChevronDownIcon
            className={cn("size-3 transition-transform", collapsed && "-rotate-90")}
            aria-hidden
          />
          <span>
            <T>Bots</T>
          </span>
        </button>
        <button
          type="button"
          aria-label={gt`New bot`}
          className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
          onClick={() => openBotDialog()}
        >
          <PlusIcon className="size-3.5" />
        </button>
      </div>

      {!collapsed && activeBots.length > 0 ? (
        <ul className="space-y-0.5 px-1">
          {activeBots.map((bot) => {
            const isRunning = activeRunsByBot.has(bot.id);
            return (
              <li key={bot.id} className="group flex items-center gap-1">
                <button
                  type="button"
                  aria-current={isShown(bot) ? "page" : undefined}
                  className={cn(
                    "flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-left text-xs text-foreground",
                    isShown(bot) ? "bg-sidebar-row-active" : "hover:bg-sidebar-row-hover",
                  )}
                  onClick={() => {
                    if (isMobile) setOpenMobile(false);
                    openBotPage(primaryEnvironmentId, bot.id);
                  }}
                >
                  <LiveBotFace environmentId={primaryEnvironmentId} bot={bot} className="size-6" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{bot.name}</span>
                    {bot.about ? (
                      <span className="block truncate text-2xs text-muted-foreground">
                        {bot.about}
                      </span>
                    ) : null}
                  </span>
                  {isRunning ? (
                    <span
                      className="size-1.5 shrink-0 rounded-full bg-primary"
                      aria-label={gt`Working`}
                    />
                  ) : null}
                </button>
                <button
                  type="button"
                  aria-label={gt`Configure bot`}
                  className="rounded p-1 text-muted-foreground opacity-0 transition-opacity hover:bg-accent hover:text-foreground group-hover:opacity-100"
                  onClick={() => openBotDialog(bot)}
                >
                  <Settings2Icon className="size-3" />
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}

      {dialog}
    </SidebarGroup>
  );
}
