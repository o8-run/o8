import type { O8DrawTalkEvent, O8DrawTalkHearing } from "@oper8/contracts/o8DrawTalk";
import { matchSensitiveApp } from "@oper8/shared/o8/sensitive-apps";

import type { DrawTalkSurface, SurfaceInput } from "./drawTalkSession.ts";
import type { MacScreen, ScreenWindow } from "./macScreen.ts";
import {
  addStroke,
  type Drawing,
  EMPTY_DRAWING,
  finishedMarks,
  marksInView,
  overlaps,
  type Rect,
} from "./marks.ts";

/** The list of windows costs a millisecond, so it is read less often than the keys. */
const WINDOWS_EVERY = 3;
/** Long enough to be on a picture cut out of the movie, short enough to clear the way again. */
const MARK_STAYS_MS = 2_500;
/** Icons in the menu bar are windows too, and always there. */
const MENU_BAR_HEIGHT = 40;

const covers = (front: Rect, back: Rect) =>
  front.x <= back.x &&
  front.y <= back.y &&
  front.x + front.width >= back.x + back.width &&
  front.y + front.height >= back.y + back.height;

/** Whether a password app can be seen on this screen. `windows` go front to back. */
const showsSecrets = (windows: ReadonlyArray<ScreenWindow>, surfaceId: number, screen: Rect) =>
  windows.some(
    ({ app, bounds }, index) =>
      bounds.height > MENU_BAR_HEIGHT &&
      matchSensitiveApp(app) !== null &&
      overlaps(bounds, screen) &&
      !windows
        .slice(0, index)
        .some(
          (front) => front.id !== surfaceId && front.layer === 0 && covers(front.bounds, bounds),
        ),
  );

/**
 * One recording. The main page makes the movie; this side says which screen, when to pause and
 * where the marks were. Clicks go to the app underneath, except on the bar and while the pen is held.
 */
export function beginRecording({
  surface,
  screen,
  pointer,
  emit,
  onError,
  onEnd,
}: {
  readonly surface: DrawTalkSurface;
  readonly screen: Promise<MacScreen>;
  readonly pointer: () => { readonly x: number; readonly y: number };
  readonly emit: (event: O8DrawTalkEvent) => void;
  readonly onError: (error: unknown) => void;
  readonly onEnd: () => void;
}) {
  const { bounds } = surface;
  let drawing: Drawing = EMPTY_DRAWING;
  let shown = 0;
  let ended = false;
  let mac: MacScreen | null = null;
  let clicks: number | null = null;
  let turn = 0;
  // The shortcut that starts a recording may hold the same key as the pen.
  let released = false;
  let pen = false;
  let onBar = false;
  let through = true;
  let paused = false;
  void screen.then((opened) => (mac = opened)).catch((error: unknown) => fail(error));

  const end = () => {
    ended = true;
    onEnd();
    surface.close();
  };
  const fail = (error: unknown) => {
    if (ended) return;
    onError(error);
    end();
    emit({ type: "failed" });
  };
  const leave = () => {
    if (ended) return;
    end();
    emit({ type: "cancelled" });
  };
  const finish = () => {
    if (ended) return;
    end();
    emit({ type: "finishing" });
    emit({ type: "finished", pictures: [], marks: finishedMarks(drawing, [drawing.view]) });
  };

  const inSight = (now: number) =>
    marksInView(drawing).filter(({ strokes }) => strokes.at(-1)!.endedAt > now - MARK_STAYS_MS);
  const show = (marks: ReturnType<typeof inSight>) => {
    shown = marks.length;
    surface.tell({ type: "scene", marks });
  };
  const steer = () => {
    if (through === !(pen || onBar)) return;
    through = !through;
    surface.letThrough(through);
  };

  /** Many times a second, to follow the person's hands. */
  const look = (now: number) => {
    if (ended || mac === null) return;
    const hand = mac.hand();
    released ||= !hand.shift;
    // A line under way is finished even when the key goes up first.
    const penNow = released && (hand.shift || (pen && hand.pressed));
    if (penNow !== pen) {
      pen = penNow;
      surface.tell({ type: "pen", down: pen });
      steer();
    }
    if (clicks !== null && hand.clicks !== clicks && through) {
      const at = pointer();
      surface.tell({ type: "click", x: at.x - bounds.x, y: at.y - bounds.y });
    }
    clicks = hand.clicks;
    const marks = inSight(now);
    if (marks.length !== shown) show(marks);
    turn += 1;
    if (turn % WINDOWS_EVERY !== 0) return;
    const secret = showsSecrets(mac.windows(), surface.windowId, bounds);
    if (secret === paused) return;
    paused = secret;
    surface.tell({ type: "paused", paused });
    emit({ type: "paused", paused });
  };

  const receive = (input: SurfaceInput) => {
    if (ended) return;
    switch (input.type) {
      case "stroke":
        drawing = addStroke(drawing, input.stroke);
        return show(inSight(input.stroke.endedAt));
      case "on-bar":
        onBar = input.on;
        return steer();
      case "finish":
        return finish();
      case "leave":
        return leave();
    }
  };

  surface.letThrough(true);
  return {
    look,
    receive,
    leave,
    fail,
    screenMoved: () => {},
    hearing: (hearing: O8DrawTalkHearing) => surface.tell({ type: "hearing", ...hearing }),
  };
}
