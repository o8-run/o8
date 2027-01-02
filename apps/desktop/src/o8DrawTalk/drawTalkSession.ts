import type { O8DrawTalkEvent, O8DrawTalkHearing } from "@oper8/contracts/o8DrawTalk";
import { matchSensitiveApp } from "@oper8/shared/o8/sensitive-apps";

import type { MacScreen, ScreenPicture, ScreenWindow } from "./macScreen.ts";
import {
  addStroke,
  clearView,
  continuesLastMark,
  type Drawing,
  EMPTY_DRAWING,
  finishedMarks,
  marksInView,
  nextView,
  pictureArea,
  type Rect,
  screenChanged,
  type Stroke,
  undoStroke,
} from "./marks.ts";

export type SceneMark = ReturnType<typeof marksInView>[number];

/** A cut of the screen still without its marks. */
export interface BarePicture {
  readonly pixels: Uint8Array<ArrayBuffer>;
  readonly width: number;
  readonly height: number;
  readonly area: Rect;
  readonly marks: ReadonlyArray<SceneMark>;
}

export type SurfaceMessage =
  | { readonly type: "scene"; readonly marks: ReadonlyArray<SceneMark> }
  | ({ readonly type: "hearing" } & O8DrawTalkHearing)
  /** The rest only while recording. */
  | { readonly type: "pen"; readonly down: boolean }
  | { readonly type: "click"; readonly x: number; readonly y: number }
  | { readonly type: "paused"; readonly paused: boolean };

export type SurfaceInput =
  | { readonly type: "pen-down"; readonly at: number }
  | { readonly type: "stroke"; readonly stroke: Stroke }
  | { readonly type: "scroll"; readonly right: number; readonly down: number }
  | { readonly type: "moved" }
  | { readonly type: "on-bar"; readonly on: boolean }
  | { readonly type: "undo" }
  | { readonly type: "clear" }
  | { readonly type: "finish" }
  | { readonly type: "leave" };

/** The window over the screen that takes the pen. */
export interface DrawTalkSurface {
  readonly windowId: number;
  readonly bounds: Rect;
  readonly tell: (message: SurfaceMessage) => void;
  /** While true, clicks and scrolling reach the app underneath. */
  readonly letThrough: (through: boolean) => void;
  /** Draws the marks on it and gives back a PNG. One at a time. */
  readonly compose: (picture: BarePicture) => Promise<Uint8Array<ArrayBuffer>>;
  readonly hide: () => void;
  readonly close: () => void;
}

interface Look {
  readonly picture: ScreenPicture;
  readonly small: Uint8Array;
  readonly windows: ReadonlyArray<ScreenWindow>;
}

const SMALL = { width: 480, height: 270 };
const LONGEST_EDGE = 2_048;

/**
 * One time of drawing and talking. The screen is looked at when the pen goes down, never before, so
 * a picture shows what the mark was drawn on. `leave` keeps nothing.
 */
export function beginDrawTalk({
  surface,
  screen,
  emit,
  onError,
  onEnd,
}: {
  readonly surface: DrawTalkSurface;
  readonly screen: Promise<MacScreen>;
  readonly emit: (event: O8DrawTalkEvent) => void;
  readonly onError: (error: unknown) => void;
  /** Runs once, as soon as the screen is free again. */
  readonly onEnd: () => void;
}) {
  let drawing: Drawing = EMPTY_DRAWING;
  let state: "drawing" | "finishing" | "ended" = "drawing";
  const looks = new Map<number, Look>();
  const pictures = new Map<number, Uint8Array<ArrayBuffer>>();
  // One at a time: a full picture of a 5K screen is 59 MB.
  let work = Promise.resolve();

  const show = (next: Drawing) => {
    drawing = next;
    surface.tell({ type: "scene", marks: marksInView(drawing) });
  };

  const end = () => {
    state = "ended";
    for (const look of looks.values()) look.picture.release();
    looks.clear();
    pictures.clear();
    surface.close();
  };

  const leave = () => {
    if (state === "ended") return;
    if (state === "drawing") onEnd();
    end();
    emit({ type: "cancelled" });
  };

  const fail = (error: unknown) => {
    if (state === "ended") return;
    onError(error);
    if (state === "drawing") onEnd();
    end();
    emit({ type: "failed" });
  };

  const look = async (): Promise<Look | null> => {
    const mac = await screen;
    const windows = mac
      .windows()
      .filter(({ id, app }) => id !== surface.windowId && matchSensitiveApp(app) === null);
    const picture = await mac.capture(
      surface.bounds,
      windows.map(({ id }) => id),
    );
    const small = await picture.pixels({ x: 0, y: 0, ...sizeOf(picture) }, SMALL);
    if (state !== "ended") return { picture, small, windows };
    picture.release();
    return null;
  };

  const settle = async (view: number) => {
    const marks = marksInView(drawing, view);
    const seen = looks.get(view) ?? (marks.length > 0 ? await look() : null);
    looks.delete(view);
    if (!seen) return;
    if (marks.length > 0) await cut(view, seen, marks);
    else seen.picture.release();
  };

  const cut = async (view: number, seen: Look, marks: ReadonlyArray<SceneMark>) => {
    const { bounds } = surface;
    const area = pictureArea(
      marks,
      seen.windows
        .filter(({ layer }) => layer === 0)
        .map((window) => ({
          ...window.bounds,
          x: window.bounds.x - bounds.x,
          y: window.bounds.y - bounds.y,
        })),
      { x: 0, y: 0, width: bounds.width, height: bounds.height },
    );
    const density = seen.picture.width / bounds.width;
    const shrink = Math.min(1, LONGEST_EDGE / (Math.max(area.width, area.height) * density));
    const size = {
      width: Math.round(area.width * density * shrink),
      height: Math.round(area.height * density * shrink),
    };
    const part = {
      x: area.x * density,
      y: area.y * density,
      width: area.width * density,
      height: area.height * density,
    };
    const pixels = await seen.picture.pixels(part, size).finally(seen.picture.release);
    if (state === "ended") return;
    pictures.set(view, await surface.compose({ pixels, ...size, area, marks }));
  };

  const queue = (task: () => Promise<void>) => {
    work = work.then(() => (state === "ended" ? undefined : task())).catch(fail);
  };

  const penDown = (at: number) => {
    const { view } = drawing;
    if (looks.has(view) && continuesLastMark(drawing, at)) return;
    queue(async () => {
      const seen = await look();
      if (!seen) return;
      const before = looks.get(view);
      if (!before) {
        looks.set(view, seen);
      } else if (view === drawing.view && screenChanged(before.small, seen.small)) {
        show(nextView(drawing, at));
        looks.set(drawing.view, seen);
        await settle(view);
      } else {
        seen.picture.release();
      }
    });
  };

  /** Something else is on the screen now: what was drawn so far stays with the old picture. */
  const screenMoved = () => {
    const { view } = drawing;
    if (state !== "drawing") return;
    if (marksInView(drawing).length === 0 && !looks.has(view)) return;
    show(nextView(drawing));
    queue(() => settle(view));
  };

  const finish = () => {
    if (state !== "drawing") return;
    state = "finishing";
    surface.hide();
    onEnd();
    emit({ type: "finishing" });
    queue(async () => {
      await settle(drawing.view);
      if (drawing.marks.length === 0) {
        // Talking without drawing still says "look at this": the whole screen goes along.
        const seen = await look();
        if (!seen) return;
        await cut(drawing.view, seen, []);
      }
      const taken = [...pictures.entries()].toSorted(([a], [b]) => a - b);
      if (state === "ended") return;
      const marks = finishedMarks(
        drawing,
        taken.map(([view]) => view),
      );
      end();
      emit({ type: "finished", pictures: taken.map(([, picture]) => picture), marks });
    });
  };

  const receive = (input: SurfaceInput) => {
    if (state !== "drawing") return;
    switch (input.type) {
      case "pen-down":
        return penDown(input.at);
      case "stroke":
        return show(addStroke(drawing, input.stroke));
      case "scroll":
        surface.letThrough(true);
        screenMoved();
        // macOS gives a whole swipe to the window it began on, so this one has to be passed on.
        return void screen.then((mac) => mac.scroll(input.right, input.down)).catch(() => {});
      case "moved":
        return surface.letThrough(false);
      case "undo":
        return show(undoStroke(drawing));
      case "clear":
        return show(clearView(drawing));
      case "finish":
        return finish();
      case "leave":
        return leave();
    }
  };

  return {
    receive,
    leave,
    fail,
    screenMoved,
    hearing: (hearing: O8DrawTalkHearing) => surface.tell({ type: "hearing", ...hearing }),
    /** Settles once nothing is left to do. */
    idle: () => work,
  };
}

const sizeOf = ({ width, height }: ScreenPicture) => ({ width, height });
