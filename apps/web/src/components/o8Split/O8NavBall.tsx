import { useGT } from "gt-react";
import { MaximizeIcon, MinusIcon, PlusIcon } from "lucide-react";
import { type PointerEvent, type ReactNode, useEffect, useRef } from "react";

import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { isCardPane } from "./canvasCards";
import { isMediaPane, mediaOf, useLoadedMedia } from "./canvasMedia";
import { boundsOf, type Point } from "./freeCanvas";
import {
  areaInView,
  cardsOn,
  goToCard,
  panBy,
  showEverything,
  slideTo,
  zoomBy,
} from "./freeCanvasActions";
import { keepFreeCanvas, useFreeCanvas } from "./freeCanvasStore";
import { type BallScene, createBall, underBall } from "./navBall";
import { MAIN_PANE, type Rect } from "./splitLayout";
import { useSplitLayoutStore } from "./splitLayoutStore";
import { TuckAway, useTuckAway } from "./tuckAway";

/** The ball is small and the canvas large, so the view goes further than the hand. */
const ROLL = 4.5;
/** How close to the canvas's lower left corner calls the ball back, and over a card, which is in use. */
const NEAR = 150;
const NEAR_ON_CARD = 48;
/** The ball shows a little more than the screen does, but not much more than there is. */
const REACH = 1.6;
const ROOM = 1.15;
const CLICK_PX = 4;

/** The ball shows while the view moves too. */
export const useNavBall = (held: boolean) =>
  useTuckAway({
    held,
    followsView: true,
    near: ({ left, bottom, onCard }) => Math.max(left, bottom) < (onCard ? NEAR_ON_CARD : NEAR),
  });

/**
 * The canvas as a glass ball in the corner, as the first oper8 had it: the cards around the view,
 * curling away at the rim. Rolling it moves the view, a click goes to a card, a scroll zooms.
 */
export function O8NavBall({ tuck }: { readonly tuck: ReturnType<typeof useNavBall> }) {
  const gt = useGT();
  return (
    <TuckAway
      tuck={tuck}
      className="bottom-6 left-4 size-40"
      round
      beyond="-bottom-2.5 left-1/2 h-6.5 w-20.5 -translate-x-1/2"
    >
      <div data-o8-nav-ball="" className="relative size-full">
        <Ball label={gt`Canvas map`} awake={tuck.awake} />
        <div
          role="toolbar"
          aria-label={gt`Zoom`}
          className="absolute -bottom-2.5 left-1/2 flex -translate-x-1/2 items-center rounded-full border bg-popover px-1 text-popover-foreground shadow-md"
        >
          <PillButton label={gt`Zoom out`} onClick={() => zoomBy(0.8)}>
            <MinusIcon />
          </PillButton>
          <PillButton label={gt`Show everything`} onClick={showEverything}>
            <MaximizeIcon />
          </PillButton>
          <PillButton label={gt`Zoom in`} onClick={() => zoomBy(1.25)}>
            <PlusIcon />
          </PillButton>
        </div>
      </div>
    </TuckAway>
  );
}

function PillButton(props: {
  readonly label: string;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <SharedTooltipTrigger
      render={
        <Button
          variant="ghost-muted"
          size="icon-xs"
          aria-label={props.label}
          onClick={props.onClick}
        >
          {props.children}
        </Button>
      }
      label={props.label}
      side="top"
    />
  );
}

const toneOf = (id: string) =>
  id === MAIN_PANE ? "main" : isCardPane(id) || isMediaPane(id) ? "tool" : "chat";

/** What the ball shows: the surroundings of the screen, whose middle stays its middle. */
function facing({ x, y, w, h }: Rect, cards: Rect | null): Rect {
  const middle = { x: x + w / 2, y: y + h / 2 };
  const far = cards && {
    w: Math.max(middle.x - cards.x, cards.x + cards.w - middle.x),
    h: Math.max(middle.y - cards.y, cards.y + cards.h - middle.y),
  };
  const by = far ? Math.min(REACH, 2 * ROOM * Math.max(far.w / w, far.h / h)) : REACH;
  return { x: middle.x - (w * by) / 2, y: middle.y - (h * by) / 2, w: w * by, h: h * by };
}

function Ball({ label, awake }: { readonly label: string; readonly awake: boolean }) {
  const canvas = useFreeCanvas();
  const root = useSplitLayoutStore((state) => state.root);
  useLoadedMedia();
  const hostRef = useRef<HTMLDivElement>(null);
  const ballRef = useRef<ReturnType<typeof createBall>>(null);
  const rollRef = useRef<{ readonly start: Point; last: Point; moved: boolean } | null>(null);
  const cards = cardsOn(canvas, root);
  const scene: BallScene = {
    cards: cards.map(([id, box]) => {
      const media = isMediaPane(id) ? mediaOf(id) : null;
      return { box, tone: toneOf(id), photo: media?.kind === "image" ? media.src : null };
    }),
    area: facing(areaInView(canvas.view), boundsOf(cards.map(([, box]) => box))),
    gliding: canvas.gliding,
  };

  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- the ball is a WebGL drawing, outside of what React draws
  useEffect(() => {
    if (!hostRef.current) return;
    const ball = createBall(hostRef.current);
    ballRef.current = ball;
    return () => {
      ballRef.current = null;
      ball?.dispose();
    };
  }, []);
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- draws the WebGL ball anew after each change
  useEffect(() => {
    if (awake) ballRef.current?.show(scene);
  });

  const release = (event: PointerEvent<HTMLElement>) => {
    const roll = rollRef.current;
    rollRef.current = null;
    if (!roll) return;
    if (roll.moved) return keepFreeCanvas();
    const { x, y, width } = event.currentTarget.getBoundingClientRect();
    const point = underBall(scene, {
      x: ((event.clientX - x) / width) * 2 - 1,
      y: ((event.clientY - y) / width) * 2 - 1,
    });
    const card = cards.findLast(
      ([, box]) =>
        point.x > box.x && point.x < box.x + box.w && point.y > box.y && point.y < box.y + box.h,
    );
    if (card) goToCard(card[0]);
    else slideTo(point);
  };
  return (
    <div
      ref={hostRef}
      role="img"
      aria-label={label}
      data-o8-ball=""
      className="size-full cursor-grab touch-none overflow-hidden rounded-full active:cursor-grabbing"
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        const at = { x: event.clientX, y: event.clientY };
        rollRef.current = { start: at, last: at, moved: false };
      }}
      onPointerMove={(event) => {
        const roll = rollRef.current;
        if (!roll) return;
        const at = { x: event.clientX, y: event.clientY };
        roll.moved ||= Math.hypot(at.x - roll.start.x, at.y - roll.start.y) > CLICK_PX;
        if (!roll.moved) return;
        panBy((roll.last.x - at.x) * ROLL, (roll.last.y - at.y) * ROLL);
        roll.last = at;
      }}
      onPointerUp={release}
      onPointerCancel={() => {
        rollRef.current = null;
        keepFreeCanvas();
      }}
    />
  );
}
