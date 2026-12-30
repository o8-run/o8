import { HOLD_MS, HOLD_RELEASE_MS, makeHold } from "@oper8/client-runtime/state/o8-hold";
import { CheckIcon } from "lucide-react";
import { T } from "gt-react";
import {
  type PointerEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { type ButtonSize, type ButtonVariant, buttonVariants } from "~/components/ui/button";
import { requestConfirmDialog } from "~/confirmDialog";
import { cn } from "~/lib/utils";

/** Lets a key pressed elsewhere on the page hold a button, as a shortcut does. */
const byElement = new WeakMap<Element, (event: globalThis.KeyboardEvent) => void>();

/** Holds `element` for as long as the key stays down. False when it is no hold button. */
export function holdWithKey(element: Element, event: globalThis.KeyboardEvent): boolean {
  const press = byElement.get(element);
  press?.(event);
  return press !== undefined;
}

/** A press that a screen reader made up: it has no size. React Aria tells them apart the same way. */
const isMadeUp = ({ width, height, pressure, detail, pointerType }: PointerEvent) =>
  (width === 0 && height === 0) ||
  (width === 1 && height === 1 && pressure === 0 && detail === 0 && pointerType === "mouse");

const ENDS_A_HOLD = [
  "pointerdown",
  "pointerup",
  "pointercancel",
  "wheel",
  "keyup",
  "visibilitychange",
] as const;

const isPressKey = (key: string) => key === "Enter" || key === " ";

interface HoldProps {
  /** What the button says at rest, and its name for a screen reader. */
  readonly label: string;
  /** Asked in a pop-up instead, for whoever can't hold: a title, then a line on what it does. */
  readonly question: string;
  /** Runs once, after the hold or a yes to the question. */
  readonly onHeld: () => void;
  readonly disabled?: boolean;
  /** Why it can't be used right now, for a button that stays readable. */
  readonly blockedBy?: string | null;
  readonly icon?: ReactNode;
  /** For the words alone, where a narrow place has room for the icon only. */
  readonly wordsClassName?: string;
}

/** What every hold button is under its look. */
function HoldSurface({
  label,
  question,
  onHeld,
  disabled = false,
  blockedBy = null,
  icon,
  wordsClassName,
  className,
  children,
  ...props
}: HoldProps & {
  readonly className: string;
  readonly children?: ReactNode;
  readonly "aria-pressed"?: boolean;
  readonly "data-slot"?: string;
  readonly "data-needs-main"?: string;
}) {
  const [hold] = useState(makeHold);
  const phase = useSyncExternalStore(hold.subscribe, hold.getSnapshot, hold.getSnapshot);
  const button = useRef<HTMLButtonElement>(null);
  const madeUp = useRef(false);
  const holding = phase === "holding";
  const usable = !disabled && blockedBy === null;

  const start = () => {
    if (usable) hold.start(onHeld);
  };
  const ask = async () => {
    if (!usable) return;
    const agreed = await requestConfirmDialog(question);
    if (agreed === true && button.current?.disabled === false) onHeld();
  };

  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- a button that may no longer be pressed lets go of the hold it was in
  useEffect(() => {
    if (!usable) hold.letGo();
  }, [usable, hold]);

  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- while held, listens on the page for all that ends a hold: a second finger or key, scrolling, a lost focus
  useEffect(() => {
    if (!holding || button.current === null) return;
    const doc = button.current.ownerDocument;
    const ends = new AbortController();
    const { signal } = ends;
    for (const type of ENDS_A_HOLD)
      doc.addEventListener(type, hold.letGo, { capture: true, passive: true, signal });
    doc.addEventListener(
      "keydown",
      (event) => {
        if (!event.repeat) hold.letGo();
      },
      { capture: true, signal },
    );
    doc.defaultView?.addEventListener("blur", hold.letGo, { signal });
    return () => ends.abort();
  }, [holding, hold]);

  return (
    <button
      {...props}
      ref={(node) => {
        button.current = node;
        if (node === null) return;
        byElement.set(node, (event) => {
          if (!event.repeat) start();
        });
      }}
      type="button"
      disabled={disabled}
      aria-label={label}
      aria-disabled={blockedBy !== null || undefined}
      aria-description={blockedBy ?? undefined}
      className={cn(
        "relative touch-manipulation select-none [-webkit-touch-callout:none]",
        className,
      )}
      onPointerDown={(event) => {
        madeUp.current = isMadeUp(event);
        if (madeUp.current) return;
        // A finger is tied to what it touched first; untied, sliding off counts as leaving.
        if (event.currentTarget.hasPointerCapture(event.pointerId))
          event.currentTarget.releasePointerCapture(event.pointerId);
        if (event.button === 0 && event.isPrimary) start();
      }}
      onPointerLeave={hold.letGo}
      onBlur={hold.letGo}
      onContextMenu={(event) => {
        if (holding) event.preventDefault();
      }}
      onKeyDown={(event) => {
        if (!isPressKey(event.key)) return;
        // Neither key may click as well.
        event.preventDefault();
        if (!event.repeat) start();
      }}
      onKeyUp={(event) => {
        if (isPressKey(event.key)) event.preventDefault();
      }}
      onClick={(event) => {
        // A click without a press comes from a screen reader or another aid, which can't hold.
        if (event.detail === 0 || madeUp.current) void ask();
        madeUp.current = false;
      }}
    >
      <span
        aria-hidden
        data-slot="hold-fill"
        className={cn(
          "pointer-events-none absolute -inset-px rounded-[inherit] bg-current opacity-20",
          "motion-safe:transition-[clip-path] motion-reduce:transition-opacity",
          phase === "idle"
            ? "ease-out motion-safe:[clip-path:inset(0_100%_0_0)] motion-reduce:opacity-0"
            : "ease-linear motion-safe:[clip-path:inset(0)]",
        )}
        style={{ transitionDuration: `${holding ? HOLD_MS : HOLD_RELEASE_MS}ms` }}
      />
      {icon === undefined ? null : phase === "done" ? (
        <CheckIcon aria-hidden className="size-3.5" />
      ) : (
        icon
      )}
      {/* The words share one cell, so the button keeps its width while they change. */}
      <span aria-hidden className={cn("relative grid min-w-0", wordsClassName)}>
        <Words shown={phase === "idle" || (phase === "done" && icon !== undefined)}>{label}</Words>
        <Words shown={holding}>
          <T>Keep holding</T>
        </Words>
        {icon === undefined ? (
          <Words shown={phase === "done"}>
            <CheckIcon className="size-3.5" />
          </Words>
        ) : null}
      </span>
      {children}
    </button>
  );
}

function Words(props: { readonly shown: boolean; readonly children: ReactNode }) {
  return (
    <span
      dir="auto"
      className={cn(
        "col-start-1 row-start-1 flex min-w-0 items-center justify-center break-words",
        props.shown ? null : "invisible",
      )}
    >
      {props.children}
    </span>
  );
}

/** An answer someone picks. One that is `stacked` has a line of help under its words. */
export const answerClassName = (input: { readonly picked: boolean; readonly stacked: boolean }) =>
  cn(
    "flex min-w-0 cursor-pointer gap-2 rounded-lg border bg-background py-1.5 pr-2 pl-3 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:scale-[0.98] motion-safe:transition-transform disabled:cursor-default disabled:opacity-60",
    input.stacked ? "flex-col gap-0.5 py-2 pr-3" : "items-center justify-between",
    input.picked ? "border-primary" : "border-input hover:border-primary/60",
  );

/** A held answer beside plain ones that wear `answerClassName`. */
export function HoldAnswer({
  picked,
  stacked = false,
  ...props
}: Omit<HoldProps, "icon" | "wordsClassName"> & {
  readonly picked: boolean;
  readonly stacked?: boolean;
  /** Its help, or its shortcut. */
  readonly children: ReactNode;
}) {
  return (
    <HoldSurface
      {...props}
      aria-pressed={picked}
      className={answerClassName({ picked, stacked })}
      wordsClassName="justify-items-start"
    />
  );
}

/**
 * A button for what can't be taken back: it acts once the press has lasted, and an early release
 * does nothing. Looks like a `Button`.
 */
export function HoldButton({
  variant = "default",
  size = "default",
  ...props
}: HoldProps & {
  readonly variant?: ButtonVariant;
  readonly size?: ButtonSize;
  readonly "data-needs-main"?: string;
}) {
  return (
    <HoldSurface {...props} data-slot="button" className={buttonVariants({ size, variant })} />
  );
}
