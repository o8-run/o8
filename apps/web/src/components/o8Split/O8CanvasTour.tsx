import type { ScopedThreadRef } from "@oper8/contracts/environment";
import { useGT } from "gt-react";
import { CheckIcon, CircleIcon } from "lucide-react";
import {
  type ReactNode,
  type RefObject,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { useComposerHandleContext } from "../../composerHandleContext";
import { observeResize } from "../../lib/observeResize";
import { cn, isMacPlatform } from "../../lib/utils";
import { Button } from "../ui/button";
import { useCanvasTools } from "./O8CanvasMenu";
import {
  TOUR,
  type TourStep,
  endCanvasTour,
  goToStep,
  hasTried,
  placeTourCard,
  useCanvasTour,
} from "./canvasTour";
import { type Point, overlapOf, toScreen } from "./freeCanvas";
import { cardsOn, goToCard } from "./freeCanvasActions";
import { useFreeCanvas } from "./freeCanvasStore";
import { canvasSize } from "./mediaPlacement";
import { MAIN_PANE, type Rect, listPanes } from "./splitLayout";
import { useSplitLayoutStore } from "./splitLayoutStore";
import { shapeWebSurfaces } from "./webSurfaces";

/** The strip a card is dragged by, before the zoom. */
const HEADER = 44;
const LIT: Partial<Record<TourStep, string>> = {
  add: "[data-o8-tour='add']",
  arrange: "[data-o8-tour='arrange']",
  ball: "[data-o8-ball]",
  ask: "[data-o8-pane='main'] [data-chat-composer-surface]",
};

/** What the step is about, within the canvas, or null when it is out of sight. */
function litBy(step: TourStep, canvas: HTMLElement): Rect | null {
  const area = canvas.getBoundingClientRect();
  const { width, height } = canvasSize();
  const inView = (rect: Rect) =>
    overlapOf(rect, { x: 0, y: 0, w: width, h: height }) > 0 ? rect : null;
  if (step === "card") {
    const { view, ...state } = useFreeCanvas.getState();
    const top = cardsOn(state, useSplitLayoutStore.getState().root).at(-1);
    if (!top) return null;
    return inView({ ...toScreen(view, top[1]), h: HEADER * view.zoom });
  }
  const element = LIT[step] && canvas.querySelector(LIT[step]);
  if (!element) return null;
  const { x, y, width: w, height: h } = element.getBoundingClientRect();
  return inView({ x: x - area.x, y: y - area.y, w, h });
}

/** The open canvas shown a step at a time, on the canvas itself: it stays in use meanwhile. */
export function O8CanvasTour(props: {
  readonly areaRef: RefObject<HTMLDivElement | null>;
  readonly threadRef: ScopedThreadRef | null;
}) {
  const at = useCanvasTour((state) => state.at);
  const step = at === null ? undefined : TOUR[at];
  return at === null || !step ? null : <Step key={step.id} at={at} step={step.id} {...props} />;
}

function Step(props: {
  readonly at: number;
  readonly step: TourStep;
  readonly areaRef: RefObject<HTMLDivElement | null>;
  readonly threadRef: ScopedThreadRef | null;
}) {
  const { at, step, areaRef } = props;
  const gt = useGT();
  const cardRef = useRef<HTMLDivElement>(null);
  const canvas = useFreeCanvas();
  const count = useSplitLayoutStore((state) => listPanes(state.root).length);
  const before = useCanvasTour((state) => state.before);
  const [place, setPlace] = useState<{ lit: Rect | null; card: Point } | null>(null);
  const [tried, setTried] = useState(false);
  if (!tried && hasTried(step, before, { canvas, count })) setTried(true);
  const { title, body, suggestion } = useWords()[step];
  const last = at === TOUR.length - 1;

  const measure = useEffectEvent(() => {
    const root = areaRef.current?.parentElement;
    const card = cardRef.current;
    if (!root || !card) return;
    const lit = litBy(step, root);
    const size = { width: card.offsetWidth, height: card.offsetHeight };
    setPlace({ lit, card: placeTourCard(lit, size, canvasSize()) });
  });
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- the card stands beside a control, whose place only the page knows
  useLayoutEffect(() => {
    measure();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- What is lit moves with the canvas.
  }, [canvas, count]);
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- controls slide in after they are asked for, and the window changes size
  useLayoutEffect(() => {
    const area = areaRef.current;
    const root = area?.parentElement;
    if (!area || !root) return;
    const stop = observeResize(area, () => measure());
    root.addEventListener("transitionend", measure);
    return () => {
      stop();
      root.removeEventListener("transitionend", measure);
    };
  }, [areaRef]);
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- desktop pages lie over the canvas, and have to leave room for the card
  useLayoutEffect(() => {
    if (areaRef.current) shapeWebSurfaces(areaRef.current);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- The page's shape follows the card.
  }, [areaRef, place]);

  return (
    <>
      {place?.lit ? (
        <div
          aria-hidden
          data-o8-tour-light={step}
          className="pointer-events-none absolute z-40"
          style={{
            left: place.lit.x,
            top: place.lit.y,
            width: place.lit.w,
            height: place.lit.h,
          }}
        />
      ) : null}
      <div
        ref={cardRef}
        role="dialog"
        aria-label={title}
        data-o8-chrome=""
        className={cn(
          "absolute z-50 flex w-80 flex-col gap-3 rounded-xl border bg-popover p-4 text-popover-foreground text-sm shadow-lg [-webkit-app-region:no-drag]",
          !place && "opacity-0",
        )}
        style={{ left: place?.card.x ?? 0, top: place?.card.y ?? 0 }}
        onKeyDown={(event) => {
          if (event.key === "Escape") endCanvasTour();
          else if (event.key === "ArrowRight" && !last) goToStep(at + 1);
          else if (event.key === "ArrowLeft") goToStep(at - 1);
          else return;
          event.preventDefault();
          event.stopPropagation();
        }}
      >
        <div className="flex flex-col gap-1">
          <h2 className="font-medium">{title}</h2>
          <p className="text-muted-foreground">{body}</p>
        </div>
        {step === "add" ? <ToolNames threadRef={props.threadRef} /> : null}
        {step === "ask" ? <Starts /> : null}
        {suggestion ? (
          <p className="flex items-center gap-2 font-medium text-xs">
            {tried ? (
              <CheckIcon className="size-3.5 text-primary" />
            ) : (
              <CircleIcon className="size-3.5 text-muted-foreground" />
            )}
            {suggestion}
          </p>
        ) : null}
        <div className="flex items-center gap-1">
          <span className="mr-auto text-muted-foreground text-xs tabular-nums">
            {gt`${{ step: at + 1 }} of ${{ steps: TOUR.length }}`}
          </span>
          {last ? null : (
            <Button variant="ghost-muted" size="xs" onClick={endCanvasTour}>
              {gt`Skip`}
            </Button>
          )}
          {at > 0 ? (
            <Button variant="ghost" size="xs" onClick={() => goToStep(at - 1)}>
              {gt`Back`}
            </Button>
          ) : null}
          <Button
            size="xs"
            autoFocus
            data-o8-tour-next=""
            onClick={() => (last ? endCanvasTour() : goToStep(at + 1))}
          >
            {last ? gt`Done` : gt`Next`}
          </Button>
        </div>
      </div>
    </>
  );
}

function useWords(): Record<
  TourStep,
  { readonly title: string; readonly body: string; readonly suggestion?: string }
> {
  const gt = useGT();
  const key = isMacPlatform(navigator.platform) ? "⌘" : "Ctrl";
  return {
    move: {
      title: gt`Move around`,
      body: gt`The canvas has no edges. Drag the empty space or scroll to move, and hold ${{ key }} while you scroll to zoom.`,
      suggestion: gt`Drag the empty space`,
    },
    add: {
      title: gt`Put anything on it`,
      body: gt`The plus opens the list. Double-click the empty space and it lands right there. Drop in photos and videos from your computer.`,
      suggestion: gt`Add a card`,
    },
    card: {
      title: gt`Every card moves`,
      body: gt`Drag it by its top and pull its edges to size it. Right-click the top to fill the canvas, keep the card in the corner, or write a label with a line to it.`,
      suggestion: gt`Move this card`,
    },
    arrange: {
      title: gt`Keep it tidy`,
      body: gt`Tidy up lines every card up. Save a layout under a name and open it again any day. The backdrop can be your own photo.`,
      suggestion: gt`Press Tidy up`,
    },
    ball: {
      title: gt`Find your way back`,
      body: gt`The ball shows every card around you. Click one to go there, or roll the ball to move. It hides until you come near.`,
      suggestion: gt`Click a card on the ball`,
    },
    ask: {
      title: gt`Or just ask`,
      body: gt`Your agent can fill the canvas for you. Pick a start and it goes in the message box, where you can change it before you send it.`,
    },
  };
}

/** What the canvas can hold right now, straight from its own list. */
function ToolNames(props: { readonly threadRef: ScopedThreadRef | null }): ReactNode {
  const tools = useCanvasTools(props.threadRef);
  return (
    <ul className="flex flex-wrap gap-x-3 gap-y-1.5 text-muted-foreground text-xs">
      {tools.map(({ kind, name, Icon }) => (
        <li key={kind} className="flex items-center gap-1">
          <Icon className="size-3.5" />
          {name}
        </li>
      ))}
    </ul>
  );
}

function Starts() {
  const gt = useGT();
  const composerRef = useComposerHandleContext();
  const starts = [
    {
      name: gt`A video or a post`,
      ask: gt`Set up this canvas for something I want to post. First ask me what it is about. Then write the idea, the script and a shot list in one file here, and open it beside the chat. Leave room for my clips and pictures.`,
    },
    {
      name: gt`Numbers for my business`,
      ask: gt`Make a dashboard for my business: this week's numbers, what is waiting for an answer, and what comes next. First ask me where the numbers are. Then save it here as one HTML file and open it on this canvas.`,
    },
    {
      name: gt`The app I'm building`,
      ask: gt`Open the app I'm building on this canvas, with its changes and a terminal beside it.`,
    },
  ];
  return (
    <div className="flex flex-col gap-1.5">
      {starts.map(({ name, ask }) => (
        <Button
          key={name}
          variant="outline"
          size="sm"
          className="justify-start"
          onClick={() => {
            endCanvasTour();
            goToCard(MAIN_PANE);
            composerRef?.current?.insertTextAtEnd(ask, { ensureLeadingBoundary: true });
            composerRef?.current?.focusAtEnd();
          }}
        >
          {name}
        </Button>
      ))}
    </div>
  );
}
