import type { O8DrawTalkMark } from "@oper8/contracts/o8DrawTalk";

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface Stroke {
  /** x and y in turn, in points from the top left of the drawing surface. */
  readonly points: ReadonlyArray<number>;
  readonly startedAt: number;
  readonly endedAt: number;
}

export interface Mark {
  readonly view: number;
  readonly strokes: ReadonlyArray<Stroke>;
}

/** `view` counts the pictures: it goes up each time what is on the screen changes. */
export interface Drawing {
  readonly view: number;
  readonly marks: ReadonlyArray<Mark>;
}

export const EMPTY_DRAWING: Drawing = { view: 0, marks: [] };

/** An arrow's head or the second line of a cross follows quickly and lands close by. */
const SAME_MARK_WITHIN_MS = 1_000;
const SAME_MARK_WITHIN_POINTS = 32;

export function strokeBounds(strokes: ReadonlyArray<Stroke>): Rect {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const { points } of strokes) {
    for (let index = 0; index + 1 < points.length; index += 2) {
      left = Math.min(left, points[index]!);
      right = Math.max(right, points[index]!);
      top = Math.min(top, points[index + 1]!);
      bottom = Math.max(bottom, points[index + 1]!);
    }
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}

export const overlaps = (a: Rect, b: Rect, slack = 0) =>
  a.x - slack <= b.x + b.width &&
  b.x - slack <= a.x + a.width &&
  a.y - slack <= b.y + b.height &&
  b.y - slack <= a.y + a.height;

const markStart = (mark: Mark) => mark.strokes[0]!.startedAt;
const markEnd = (mark: Mark) => mark.strokes.at(-1)!.endedAt;

/** True when a stroke begun at `at` still counts as part of the mark before it. */
export const continuesLastMark = (drawing: Drawing, at: number) => {
  const last = drawing.marks.at(-1);
  return last?.view === drawing.view && at - markEnd(last) <= SAME_MARK_WITHIN_MS;
};

export function addStroke(drawing: Drawing, stroke: Stroke): Drawing {
  if (stroke.points.length < 2) return drawing;
  const last = drawing.marks.at(-1);
  if (
    last &&
    continuesLastMark(drawing, stroke.startedAt) &&
    overlaps(strokeBounds(last.strokes), strokeBounds([stroke]), SAME_MARK_WITHIN_POINTS)
  ) {
    return {
      ...drawing,
      marks: [...drawing.marks.slice(0, -1), { ...last, strokes: [...last.strokes, stroke] }],
    };
  }
  return { ...drawing, marks: [...drawing.marks, { view: drawing.view, strokes: [stroke] }] };
}

/** Undo and clear touch only what is still in sight. */
export function undoStroke(drawing: Drawing): Drawing {
  const last = drawing.marks.at(-1);
  if (last?.view !== drawing.view) return drawing;
  const strokes = last.strokes.slice(0, -1);
  return {
    ...drawing,
    marks: [...drawing.marks.slice(0, -1), ...(strokes.length > 0 ? [{ ...last, strokes }] : [])],
  };
}

export const clearView = (drawing: Drawing): Drawing => ({
  ...drawing,
  marks: drawing.marks.filter((mark) => mark.view !== drawing.view),
});

export const marksInView = (drawing: Drawing, view = drawing.view) =>
  drawing.marks.flatMap((mark, index) =>
    mark.view === view ? [{ number: index + 1, strokes: mark.strokes }] : [],
  );

/** Starts a new picture. A mark begun at or after `from` was drawn on the new one. */
export function nextView(drawing: Drawing, from = Infinity): Drawing {
  const view = drawing.view + 1;
  return {
    view,
    marks: drawing.marks.map((mark) =>
      mark.view === drawing.view && markStart(mark) >= from ? { ...mark, view } : mark,
    ),
  };
}

/** The marks as the message needs them, each pointing at its picture's place in `views`. */
export const finishedMarks = (
  drawing: Drawing,
  views: ReadonlyArray<number>,
): ReadonlyArray<O8DrawTalkMark> =>
  drawing.marks.flatMap((mark, index) => {
    const picture = views.indexOf(mark.view);
    return picture === -1
      ? []
      : [{ number: index + 1, picture, startedAt: markStart(mark), endedAt: markEnd(mark) }];
  });

const MARK_MARGIN = 40;

/** The windows under the marks and the marks themselves, or the whole screen for the bare desktop. */
export function pictureArea(
  marks: ReadonlyArray<{ readonly strokes: ReadonlyArray<Stroke> }>,
  /** Front to back, in the drawing surface's points. */
  windows: ReadonlyArray<Rect>,
  screen: Rect,
): Rect {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  const include = (rect: Rect) => {
    left = Math.min(left, rect.x);
    top = Math.min(top, rect.y);
    right = Math.max(right, rect.x + rect.width);
    bottom = Math.max(bottom, rect.y + rect.height);
  };
  for (const mark of marks) {
    const bounds = strokeBounds(mark.strokes);
    const middle = {
      x: bounds.x + bounds.width / 2,
      y: bounds.y + bounds.height / 2,
      width: 0,
      height: 0,
    };
    const under = windows.find((window) => overlaps(window, middle));
    if (!under) return screen;
    include(under);
    include({
      x: bounds.x - MARK_MARGIN,
      y: bounds.y - MARK_MARGIN,
      width: bounds.width + 2 * MARK_MARGIN,
      height: bounds.height + 2 * MARK_MARGIN,
    });
  }
  left = Math.max(screen.x, Math.floor(left));
  top = Math.max(screen.y, Math.floor(top));
  right = Math.min(screen.x + screen.width, Math.ceil(right));
  bottom = Math.min(screen.y + screen.height, Math.ceil(bottom));
  return right > left && bottom > top
    ? { x: left, y: top, width: right - left, height: bottom - top }
    : screen;
}

const PIXEL_MOVED = 24;
/** A caret, a clock or a spinner stays under this; a scroll or another window does not. */
const SCREEN_MOVED = 0.015;

/** Whether two small pictures of the same screen show something else. */
export function screenChanged(before: Uint8Array, after: Uint8Array): boolean {
  if (before.length !== after.length) return true;
  let moved = 0;
  for (let index = 0; index < before.length; index += 4) {
    if (
      Math.abs(before[index]! - after[index]!) > PIXEL_MOVED ||
      Math.abs(before[index + 1]! - after[index + 1]!) > PIXEL_MOVED ||
      Math.abs(before[index + 2]! - after[index + 2]!) > PIXEL_MOVED
    )
      moved += 1;
  }
  return moved * 4 > before.length * SCREEN_MOVED;
}
