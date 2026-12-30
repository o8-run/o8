import { type ReactNode, useEffect, useEffectEvent, useRef, useState } from "react";

import { cn } from "../../lib/utils";
import { useFreeCanvas } from "./freeCanvasStore";

const LINGER_MS = 2800;
const BUSY = ":hover, :has(:focus-visible, [aria-expanded='true'])";

interface Reach {
  /** From the canvas's left edge, from its middle, and from its lower edge. */
  readonly left: number;
  readonly middle: number;
  readonly bottom: number;
  /** The pointer is on a card, which is in use, so only the very edge counts. */
  readonly onCard: boolean;
}

/** Whether a control of the open canvas shows: while somebody is at it, and a moment after. */
export function useTuckAway(options: {
  readonly near: (reach: Reach) => boolean;
  /** Shows it while the view moves too. */
  readonly followsView?: boolean;
  /** Something it opened is still open. */
  readonly held?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [awake, setAwake] = useState(true);
  const timerRef = useRef<ReturnType<typeof setInterval> | undefined>(undefined);
  const settle = useEffectEvent(() => {
    // Without a mouse there is no coming near it.
    const stays = !options.followsView && window.matchMedia("(hover: none)").matches;
    if (stays || options.held || ref.current?.matches(BUSY)) return;
    clearInterval(timerRef.current);
    setAwake(false);
  });
  const linger = () => {
    clearInterval(timerRef.current);
    timerRef.current = setInterval(settle, LINGER_MS);
  };
  const wake = () => {
    setAwake(true);
    linger();
  };
  const onView = useEffectEvent(() => {
    if (options.followsView) wake();
  });
  const onStart = useEffectEvent(linger);
  const onMove = useEffectEvent((event: PointerEvent) => {
    const canvas = ref.current?.parentElement;
    if (awake || event.buttons !== 0 || !ref.current || !canvas) return;
    if (!(event.target instanceof Element) || !canvas.contains(event.target)) return;
    const box = canvas.getBoundingClientRect();
    const beside = parseFloat(getComputedStyle(ref.current).marginLeft);
    const reach = {
      left: event.clientX - box.left - beside,
      middle: Math.abs(event.clientY - box.top - box.height / 2),
      bottom: box.bottom - event.clientY,
      onCard: event.target.closest("[data-o8-pane]") !== null,
    };
    if (options.near(reach)) wake();
  });
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- follows the view and the pointer, neither of which renders the control
  useEffect(() => {
    onStart();
    window.addEventListener("pointermove", onMove, { passive: true });
    const stop = useFreeCanvas.subscribe((state, last) => {
      if (state.view !== last.view) onView();
    });
    return () => {
      clearInterval(timerRef.current);
      window.removeEventListener("pointermove", onMove);
      stop();
    };
  }, []);
  return { ref, awake: awake || options.held === true, held: options.held === true, wake };
}

/**
 * The place of such a control, beside the chat list while that lies over the canvas. Only what is
 * inside slides, so web pages can be cut out around it.
 */
export function TuckAway(props: {
  readonly tuck: ReturnType<typeof useTuckAway>;
  readonly className: string;
  readonly round?: boolean;
  /** Where it reaches past its place, for the cut around it. */
  readonly beyond?: string;
  readonly children: ReactNode;
}) {
  const { ref, awake, held, wake } = props.tuck;
  return (
    <div
      ref={ref}
      data-o8-chrome={awake ? (props.round ? "round" : "") : undefined}
      data-o8-tuck={held ? "held" : ""}
      className={cn(
        "absolute z-40 ml-(--o8-list-over) [-webkit-app-region:no-drag]",
        !awake && "pointer-events-none",
        props.className,
      )}
      onFocus={wake}
    >
      {awake && props.beyond ? (
        <div data-o8-chrome="" className={cn("pointer-events-none absolute", props.beyond)} />
      ) : null}
      <div
        className={cn(
          "size-full transition-[translate,opacity] duration-300 ease-out",
          !awake && "opacity-0 motion-safe:-translate-x-full",
        )}
      >
        {props.children}
      </div>
    </div>
  );
}
