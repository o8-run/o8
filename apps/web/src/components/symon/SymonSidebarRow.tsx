import { useLocation, useNavigate } from "@tanstack/react-router";
import { part, plural, T, useGT } from "gt-react";
import { PhoneOffIcon } from "lucide-react";
import { useEffect, useEffectEvent } from "react";

import { cn } from "../../lib/utils";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { o8Symon } from "../../state/o8Symon";
import { useEnvironmentQuery } from "../../state/query";
import { expectsPrimaryEnvironment } from "../../state/shell";
import { SymonMark } from "../o8/O8Wordmark";
import { Button } from "../ui/button";
import { SidebarGroup, useSidebarMobile } from "../ui/sidebar";
import { toastManager } from "../ui/toast";
import { stillWaiting, useLastBriefing } from "./lastBriefing";
import { useSymonCallStatus } from "./SymonCallBar";
import { endSymonCall, isOnSymonCall, useSymonCall } from "./symonCall";
import { isSymonOnScreen, useSymonOnScreen } from "./symonOnScreen";

// The newest message already announced or already there when the app opened, so none repeats.
let announced: number | null = null;

// Outside the component: the React Compiler moves a read of `announced` in it past the write.
function announceUpTo(seq: number): number | null {
  const before = announced;
  announced = seq;
  return before;
}

let notice: string | null = null;
function showNotice(toast: Parameters<typeof toastManager.add>[0]): void {
  notice = toastManager.add(toast);
}
function closeNotice(): void {
  if (notice !== null) toastManager.close(notice);
  notice = null;
}

/** One line of what he wrote, without the marks that only mean something once rendered. */
const firstWords = (text: string) =>
  text
    .replace(/^\s*(?:#{1,6}|[-*>])\s+/gm, "")
    .replace(/\*\*|`/g, "")
    .replace(/\s+/g, " ")
    .trim();

/** Symon, above the threads: his news or what waits for the person, how much of it is unread, and a toast for news. */
export function SymonSidebarRow() {
  const gt = useGT();
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const isOpen = useLocation({ select: ({ pathname }) => /^\/symon\/?$/.test(pathname) });
  const environmentId = usePrimaryEnvironmentId();
  const state = useEnvironmentQuery(
    environmentId === null ? null : o8Symon.live({ environmentId, input: {} }),
  ).data;
  const latestSeq = state?.latestSeq;
  const newest = state?.newest ?? null;

  const announce = useEffectEvent(() => {
    if (latestSeq === undefined) return;
    const before = announceUpTo(latestSeq);
    if (before === null || !newest || newest.seq <= before || isSymonOnScreen()) return;
    // He says it out loud.
    if (isOnSymonCall()) return;
    showNotice({
      type: "info",
      title:
        newest.errand?.title ?? (newest.kind === "note" ? gt`New from Symon` : gt`Symon answered`),
      description: firstWords(newest.text),
      actionProps: { children: gt`Open`, onClick: () => void navigate({ to: "/symon" }) },
    });
  });
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- shows a toast, which lives outside React, when his pushed state brings a message
  useEffect(() => {
    if (latestSeq !== undefined) announce();
  }, [latestSeq]);

  const onScreen = useSymonOnScreen();
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- a toast lives outside React; the page now shows the same words
  useEffect(() => {
    if (onScreen) closeNotice();
  }, [onScreen]);

  const waitsForYou = useLastBriefing((last) => stillWaiting(last).length);

  const callStatus = useSymonCallStatus();
  const onCall = useSymonCall(({ state }) => state !== null && state.phase !== "ended");

  // His place is held while this computer is still being found, so the list below never moves.
  if (environmentId === null && !expectsPrimaryEnvironment()) return null;
  const unread = state?.unread ?? 0;
  const out = state?.out?.length ?? 0;
  const detail = onCall
    ? (callStatus ?? "")
    : !state
      ? ""
      : !state.reachable
        ? gt`Can't be reached right now`
        : state.waiting > 0
          ? gt`Working on it`
          : newest
            ? firstWords(newest.text)
            : waitsForYou > 0
              ? gt`${{ count: waitsForYou }} waiting for you`
              : out > 0
                ? gt`${plural(
                    { count: out },
                    {
                      one: part`${{ count: out }} chat at work`,
                      other: part`${{ count: out }} chats at work`,
                    },
                  )}`
                : "";
  return (
    <SidebarGroup className="shrink-0">
      <div className="relative">
        <button
          type="button"
          aria-current={isOpen ? "page" : undefined}
          className={cn(
            "flex h-12 w-full cursor-pointer items-center gap-2.5 rounded-md px-2 text-left",
            isOpen ? "bg-sidebar-row-active" : "hover:bg-sidebar-row-hover",
            onCall && "pr-11",
          )}
          onClick={() => {
            if (isMobile) setOpenMobile(false);
            void navigate({ to: "/symon" });
          }}
        >
          <SymonMark aria-hidden className="size-6 shrink-0 text-sidebar-foreground" />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="text-sm font-medium text-sidebar-foreground">
              <T>Symon</T>
            </span>
            {detail ? (
              <span className="truncate text-xs text-sidebar-muted-foreground" dir="auto">
                {detail}
              </span>
            ) : null}
          </span>
          {unread > 0 && !onCall ? (
            <span
              role="status"
              aria-label={gt`${{ count: unread }} unread from Symon`}
              className="flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-primary px-1 text-3xs leading-none font-medium text-primary-foreground tabular-nums"
            >
              {unread > 9 ? "9+" : unread}
            </span>
          ) : null}
        </button>
        {onCall ? (
          <Button
            size="icon-xs"
            aria-label={gt`End the call`}
            className="absolute top-1/2 right-2 -translate-y-1/2"
            onClick={() => endSymonCall()}
          >
            <PhoneOffIcon aria-hidden />
          </Button>
        ) : null}
      </div>
    </SidebarGroup>
  );
}
