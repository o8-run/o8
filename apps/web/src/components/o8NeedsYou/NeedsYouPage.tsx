import { useAtomValue } from "@effect/atom-react";
import { formatConjunctionList } from "@oper8/client-runtime/list-format";
import type { O8Need } from "@oper8/client-runtime/state/o8-needs-you";
import { part, plural, T, useGT, useLocale } from "gt-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { isElectron } from "../../env";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import { isEditableFocused } from "../../lib/editableFocus";
import { cn } from "../../lib/utils";
import { useProject } from "../../state/entities";
import { o8NeedsAtom, o8NeedsKnownAtom } from "../../state/o8NeedsYou";
import { everyO8ReviewAtom } from "../../state/o8ReviewLoop";
import { o8StartPageAtom } from "../../state/o8StartPage";
import { AnimatedHeight } from "../AnimatedHeight";
import { AskReceipts } from "../o8Ask/AskReceipts";
import { reviewDot } from "../o8/O8ReviewCard";
import type { ReviewOpens } from "../o8/O8ReviewsList";
import { RelativeTimeLabel } from "../sidebar/SidebarThreadRow";
import { holdWithKey } from "../ui/hold-button";
import { ScrollArea } from "../ui/scroll-area";
import { SidebarInset } from "../ui/sidebar";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { MergeQueues } from "./MergeQueue";
import { NeedBody } from "./NeedBody";
import { useNeedText } from "./needText";
import { StartBox } from "./StartBox";
import { StartLists } from "./StartLists";
import { useNeedOpens } from "./useNeedOpens";

/** An item that opens by itself takes no answer for this long, so none is given unread. */
const UNREAD_MS = 400;

const MAIN_ACTION =
  '[data-needs-main]:not(:disabled), [data-decision="accept"]:not(:disabled):not([aria-description])';

function Item(
  props: ReviewOpens & {
    readonly need: O8Need;
    readonly open: boolean;
    readonly onToggle: () => void;
    readonly onDone: (did: string) => void;
    readonly onShown: (body: HTMLElement) => void;
    readonly tooSoon: (need: O8Need) => boolean;
  },
) {
  const { need, open } = props;
  const project = useProject("projectId" in need ? need : null);
  const { title, why } = useNeedText(need);
  return (
    <li
      className={cn(
        "rounded-xl border",
        open ? "border-border bg-popover/70" : "border-transparent",
      )}
      onTransitionEnd={(event) => {
        // Opened low on the page, or grown by a reply, it would end below the window.
        if (open && event.propertyName === "height")
          event.currentTarget.scrollIntoView({ block: "nearest", behavior: "smooth" });
      }}
    >
      <button
        type="button"
        aria-expanded={open}
        className={cn(
          "flex w-full cursor-pointer items-start gap-3 rounded-xl px-4 py-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
          open ? null : "hover:bg-accent/50",
        )}
        onClick={(event) => {
          // After a click with the mouse, Enter answers the item instead of closing it.
          if (event.detail > 0) event.currentTarget.blur();
          props.onToggle();
        }}
      >
        <span aria-hidden className="flex h-5 w-2 shrink-0 items-center justify-center">
          <span
            className={cn(
              "size-1.5 rounded-full",
              need.kind === "review" && (need.loop.status === "failed" || need.loop.error === null)
                ? reviewDot(need.loop)
                : "bg-warning",
            )}
          />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span
            className={cn("text-sm leading-5 break-words", open ? null : "line-clamp-1")}
            dir="auto"
          >
            {title}
          </span>
          <span className="truncate text-xs text-muted-foreground">
            {[project?.title, why].filter(Boolean).join(" · ")}
          </span>
        </span>
        <span className="shrink-0 text-xs leading-5 text-muted-foreground tabular-nums">
          <RelativeTimeLabel timestamp={need.since} />
        </span>
      </button>
      <AnimatedHeight>
        {open ? (
          <div
            ref={(node) => {
              if (node) props.onShown(node);
            }}
            data-needs-body
            className="flex flex-col gap-3 pr-4 pb-4 pl-9"
            onClickCapture={(event) => {
              if (!props.tooSoon(need)) return;
              event.preventDefault();
              event.stopPropagation();
            }}
          >
            <NeedBody
              need={need}
              onDone={(did) => props.onDone(`${did} · ${title}`)}
              onOpenThread={props.onOpenThread}
              onOpenPullRequest={props.onOpenPullRequest}
            />
          </div>
        ) : null}
      </AnimatedHeight>
    </li>
  );
}

/** The day, and the two numbers that say whether anything here is for the owner. */
function StartHeading(props: {
  /** Null while a computer has not said yet. */
  readonly needs: number | null;
  readonly finished: number;
  readonly since: ReadonlyArray<string>;
  readonly day: Date;
}) {
  const { needs, finished, since } = props;
  const gt = useGT();
  const locale = useLocale();
  const dates = useFormattingLocale();
  return (
    <header className="flex flex-col gap-1.5 px-4">
      <p className="text-xs text-muted-foreground">
        {props.day.toLocaleDateString(dates, { weekday: "long", month: "long", day: "numeric" })}
      </p>
      <h1 className="text-2xl tracking-tight text-balance">
        {needs === null
          ? gt`What needs you`
          : needs === 0
            ? gt`Nothing needs you.`
            : gt`${plural(
                { count: needs },
                {
                  one: part`${{ count: needs }} thing needs you.`,
                  other: part`${{ count: needs }} things need you.`,
                },
              )}`}
        {finished === 0 ? null : (
          <span className="text-muted-foreground">
            {" "}
            {gt`${plural(
              { count: finished },
              {
                one: part`${{ count: finished }} chat is ready to see.`,
                other: part`${{ count: finished }} chats are ready to see.`,
              },
            )}`}
          </span>
        )}
      </h1>
      {since.length === 0 ? null : (
        <p className="text-sm text-muted-foreground" dir="auto">
          {gt`Since yesterday: ${{ chats: formatConjunctionList(since, locale) }}`}
        </p>
      )}
    </header>
  );
}

/** Where the day starts: what waits for the owner, what ended meanwhile, and what comes next. */
export function NeedsYouPage() {
  const gt = useGT();
  const needs = useAtomValue(o8NeedsAtom);
  const known = useAtomValue(o8NeedsKnownAtom);
  const start = useAtomValue(o8StartPageAtom);
  const { reviews } = useAtomValue(everyO8ReviewAtom);
  const day = new Date(`${useNowMinute()}:00.000Z`);
  const today = day.toDateString();
  const alone = reviews.filter(
    ({ loop }) =>
      loop.status === "merged" &&
      loop.mergesItself === true &&
      new Date(loop.updatedAt).toDateString() === today,
  ).length;
  // Null is closed by hand. A key that is gone was answered, so what took its place opens.
  const [open, setOpen] = useState<{ readonly key: string | null; readonly index: number }>({
    key: "",
    index: 0,
  });
  const [did, setDid] = useState<string | null>(null);
  const at = open.key === null ? -1 : needs.findIndex(({ key }) => key === open.key);
  // Before every computer has answered, the first one here may not be the most urgent.
  if (known && open.key !== null && needs.length > 0) {
    const index = at === -1 ? Math.min(open.index, needs.length - 1) : at;
    if (at === -1 || index !== open.index) setOpen({ key: needs[index]!.key, index });
  }

  const page = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const byKeys = useRef(false);
  /** The item the owner opened themselves, and when the open one came up. */
  const picked = useRef<string | null>(null);
  const shownAt = useRef(0);

  const openAt = (index: number) => {
    const need = needs[index];
    if (need === undefined) return;
    picked.current = need.key;
    setOpen({ key: need.key, index });
  };
  const tooSoon = (need: O8Need) =>
    picked.current !== need.key && performance.now() - shownAt.current < UNREAD_MS;
  const body = () => page.current?.querySelector<HTMLElement>("[data-needs-body]") ?? null;
  const focusAnswer = (inside: HTMLElement | null) => {
    const answer =
      inside?.querySelector<HTMLElement>(MAIN_ACTION) ?? inside?.querySelector("button");
    answer?.focus({ preventScroll: true });
    inside?.parentElement?.closest("li")?.scrollIntoView({ block: "nearest" });
  };

  const onKeyDown = useEffectEvent((event: globalThis.KeyboardEvent) => {
    const { target, key } = event;
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
    if (!(target instanceof HTMLElement) || isEditableFocused(target)) return;
    if (target !== document.body && !page.current?.contains(target)) return;
    // Words typed at the page land in its message box; Space still presses and scrolls.
    if (key.length === 1 && key !== " ") {
      box.current?.focus();
      return;
    }
    if (event.shiftKey || (key !== "ArrowDown" && key !== "ArrowUp" && key !== "Enter")) return;
    byKeys.current = true;
    if (key !== "Enter") {
      event.preventDefault();
      openAt(
        at === -1
          ? open.index
          : Math.max(0, Math.min(needs.length - 1, at + (key === "ArrowDown" ? 1 : -1))),
      );
      return;
    }
    // A focused button takes Enter itself.
    if (!event.repeat && target.closest("button, a") !== null) return;
    // Or a note box that this opens gets a line break.
    event.preventDefault();
    if (event.repeat) return;
    const main = body()?.querySelector<HTMLElement>(MAIN_ACTION);
    if (main) {
      if (!holdWithKey(main, event)) main.click();
    } else focusAnswer(body());
  });
  const onPointerDown = useEffectEvent(() => {
    byKeys.current = false;
  });
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- takes the focus from what opened the page, then listens for its keys on the document
  useEffect(() => {
    page.current?.focus({ preventScroll: true });
    const stop = new AbortController();
    const { signal } = stop;
    document.addEventListener("keydown", onKeyDown, { signal });
    document.addEventListener("pointerdown", onPointerDown, { capture: true, signal });
    return () => stop.abort();
  }, []);

  const opens = useNeedOpens();
  const count = needs.length;

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <div
        ref={page}
        tabIndex={-1}
        className="flex min-h-0 min-w-0 flex-1 flex-col bg-background text-foreground outline-none"
      >
        <WorkspacePageHeader electron={isElectron} />
        <ScrollArea scrollFade className="min-h-0 flex-1">
          <div className="mx-auto flex w-full max-w-2xl flex-col gap-4 px-4 pt-6 pb-12">
            <StartHeading
              needs={known ? count : null}
              finished={start.finished.length}
              since={start.since}
              day={day}
            />
            <ul className="flex flex-col gap-0.5">
              {needs.map((need, index) => (
                <Item
                  key={need.key}
                  need={need}
                  open={index === at}
                  onToggle={() => {
                    if (index === at) setOpen({ key: null, index });
                    else openAt(index);
                  }}
                  onDone={(what) => setDid(what)}
                  onShown={(inside) => {
                    shownAt.current = performance.now();
                    if (byKeys.current) focusAnswer(inside);
                    // With reduced motion the height does not animate, so no transition ends.
                    else
                      requestAnimationFrame(() =>
                        inside.closest("li")?.scrollIntoView({ block: "nearest" }),
                      );
                  }}
                  tooSoon={tooSoon}
                  {...opens}
                />
              ))}
            </ul>
            <p role="status" className="px-4 text-xs text-muted-foreground">
              {did ?? (count > 1 ? <T>Most urgent first. Arrows move, Enter does it.</T> : null)}
            </p>
            <MergeQueues {...opens} />
            <StartLists page={start} onOpen={opens.onOpenThread} />
            <AskReceipts onOpenThread={opens.onOpenThread} />
            {alone === 0 ? null : (
              <p className="px-4 text-xs text-muted-foreground">
                {gt`${plural(
                  { count: alone },
                  {
                    one: part`${{ count: alone }} merged on its own today`,
                    other: part`${{ count: alone }} merged on their own today`,
                  },
                )}`}
              </p>
            )}
          </div>
        </ScrollArea>
        <StartBox boxRef={box} />
      </div>
    </SidebarInset>
  );
}
