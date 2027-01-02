// An edge bar with a card beside the row under the pointer is an idea of Rahul Singh Bhadoriya
// (@rahulbhadoriiya): https://x.com/rahulbhadoriiya/status/2137922839248515357
import { useLocation } from "@tanstack/react-router";
import { useGT } from "gt-react";
import {
  type FocusEvent as ReactFocusEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { flushSync } from "react-dom";

import { useMediaQuery } from "../../hooks/useMediaQuery";
import { workspaceAreaProps } from "../../lib/workspaceFocus";
import { o8Look, o8LookActive, subscribeO8Look } from "../../o8Look";
import { registerCommands } from "../../shortcuts/dispatcher";
import { useSidebar } from "../ui/sidebar";
import { createEdgeBar, type EdgePointer, hasCard, isInReach, REACH } from "./edgeBar";
import { EdgeBarContents } from "./EdgeBarContents";

const ROW = "[data-o8-bar-row]";
const CARD = "[data-o8-bar-card]";
/** Behind a window like Settings, which lies outside the workspace, the edge is quiet. */
const WORKSPACE = "[data-slot=sidebar-wrapper]";
/** What somebody may want at the edge itself: a card, a tool, or the line that brings the list back. */
const IN_USE =
  "[data-o8-pane]:not([data-o8-docked]), [data-o8-chrome], [data-slot=sidebar-restore-edge], a, button, input, textarea, [contenteditable=true]";

/** The chat list in short, over the canvas, for as long as the pointer or the focus is at it. */
export function O8EdgeBar() {
  const { open, isMobile, mobileSheetMounted } = useSidebar();
  const readWanted = () => o8Look().bar;
  const wanted = useSyncExternalStore(subscribeO8Look, readWanted, readWanted);
  const noMouse = useMediaQuery("(hover: none)");
  const wrappedOpen = useLocation({ select: ({ pathname }) => pathname === "/wrapped" });
  const listShown = isMobile ? mobileSheetMounted : open;
  if (!o8LookActive() || !wanted || noMouse || wrappedOpen || listShown) return null;
  return <EdgeBar />;
}

function pointerIn(nav: HTMLElement, event: PointerEvent, out: boolean): EdgePointer {
  const { clientX: x, clientY: y, target } = event;
  const pointer = { x, y, held: event.buttons !== 0, row: null };
  if (target instanceof Element && nav.contains(target)) {
    if (target.closest(CARD)) return { ...pointer, at: "card" };
    const row = target.closest<HTMLElement>(ROW)?.dataset.o8BarRow ?? null;
    return { ...pointer, at: "bar", row };
  }
  if (x > REACH || !(target instanceof Element)) return { ...pointer, at: "away" };
  const reached =
    isInReach(x, { out, over: target.closest(IN_USE) !== null }) &&
    target.closest(WORKSPACE) !== null &&
    y >= nav.getBoundingClientRect().top;
  return { ...pointer, at: reached ? "edge" : "away" };
}

function EdgeBar() {
  const gt = useGT();
  const [bar] = useState(createEdgeBar);
  const { phase, row, card } = useSyncExternalStore(bar.subscribe, bar.state, bar.state);
  const out = phase === "out";
  const navRef = useRef<HTMLElement>(null);
  const cameFromRef = useRef<HTMLElement | null>(null);

  const onMove = useEffectEvent((event: PointerEvent) => {
    if (navRef.current && event.pointerType !== "touch")
      bar.point(pointerIn(navRef.current, event, out));
  });
  const onDown = useEffectEvent((event: PointerEvent) =>
    bar.press(event.target instanceof Node && navRef.current?.contains(event.target) === true),
  );
  const giveFocusBack = useEffectEvent((nav: HTMLElement | null) => {
    if (!nav?.contains(document.activeElement)) return;
    const from = cameFromRef.current;
    const back = from?.isConnected
      ? from
      : document.querySelector<HTMLElement>('[data-sidebar="trigger"]');
    back?.focus({ preventScroll: true });
  });
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- follows the pointer all over the window
  useEffect(() => {
    const root = document.documentElement;
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerdown", onDown, true);
    root.addEventListener("pointerleave", bar.leave);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerdown", onDown, true);
      root.removeEventListener("pointerleave", bar.leave);
      bar.dispose();
    };
  }, [bar]);
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- Escape and the desktop's web pages are outside the app's own tree
  useLayoutEffect(() => {
    if (!out) return;
    const nav = navRef.current;
    const root = document.documentElement;
    root.toggleAttribute("data-o8-bar-out", true);
    const unregister = registerCommands(
      {},
      {
        capture: true,
        when: (event) => event.key === "Escape" && !event.isComposing,
        onKeyDown: () => bar.close(),
      },
    );
    return () => {
      root.removeAttribute("data-o8-bar-out");
      unregister();
      giveFocusBack(nav);
    };
  }, [bar, out]);

  const focusFirst = (selector: string) =>
    navRef.current?.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true });
  const onFocus = (event: ReactFocusEvent<HTMLElement>) => {
    const { currentTarget: nav, target, relatedTarget: from } = event;
    if (!nav.contains(from)) cameFromRef.current = from instanceof HTMLElement ? from : null;
    if (!target.matches(":focus-visible")) return;
    if (target === nav || target.matches("[data-o8-list-hint]")) {
      flushSync(bar.open);
      return focusFirst(ROW);
    }
    const focused = target.closest<HTMLElement>(ROW)?.dataset.o8BarRow;
    if (focused !== undefined) bar.pick(focused);
  };
  const onBlur = (event: ReactFocusEvent<HTMLElement>) => {
    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) bar.close();
  };
  const onKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    const { key, target } = event;
    if (!(target instanceof HTMLElement) || target.matches("textarea")) return;
    const list = target.closest(`${CARD}, [data-o8-bar-rows]`);
    if (key === "ArrowDown" || key === "ArrowUp") {
      const buttons = [...(list?.querySelectorAll<HTMLElement>("button") ?? [])];
      const at = buttons.findIndex((button) => button === target);
      buttons[at + (key === "ArrowDown" ? 1 : -1)]?.focus();
    } else if (key === "ArrowRight" && hasCard(row) && !list?.matches(CARD)) {
      focusFirst(`${CARD} :is(button, textarea):enabled`);
    } else if (key === "ArrowLeft" && list?.matches(CARD)) {
      focusFirst(`${ROW}[data-picked]`);
    } else return;
    event.preventDefault();
  };

  return (
    <nav
      {...workspaceAreaProps("edge-bar", 0, gt`Chats and bots`)}
      ref={navRef}
      role="navigation"
      className="pointer-events-none fixed inset-x-2 bottom-2 z-45 outline-none"
      style={{ top: "calc(var(--workspace-controls-top) + var(--workspace-topbar-height))" }}
      onFocus={onFocus}
      onBlur={onBlur}
      onKeyDown={onKeyDown}
    >
      <button
        type="button"
        data-o8-list-hint=""
        aria-label={gt`Show chats and bots`}
        aria-expanded={out}
        tabIndex={out ? -1 : 0}
        className={out ? "opacity-0" : undefined}
      />
      {phase === "closed" ? null : (
        <EdgeBarContents
          out={out}
          row={row}
          card={card}
          onType={bar.type}
          onChoose={(act) => {
            flushSync(bar.close);
            act();
          }}
        />
      )}
    </nav>
  );
}
