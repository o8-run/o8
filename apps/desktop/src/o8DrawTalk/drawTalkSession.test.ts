import type { O8DrawTalkEvent } from "@oper8/contracts/o8DrawTalk";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  type BarePicture,
  beginDrawTalk,
  type DrawTalkSurface,
  type SurfaceMessage,
} from "./drawTalkSession.ts";
import type { MacScreen } from "./macScreen.ts";

const BOUNDS = { x: 0, y: 0, width: 1_000, height: 600 };

function setUp() {
  const events: Array<O8DrawTalkEvent> = [];
  const composed: Array<BarePicture> = [];
  const told: Array<SurfaceMessage> = [];
  const captured: Array<ReadonlyArray<number>> = [];
  const page = { shade: 0, held: 0 };
  const screen: MacScreen = {
    windows: () => [
      { id: 7, app: "oper8", layer: 1_000, bounds: BOUNDS },
      { id: 3, app: "1Password", layer: 0, bounds: BOUNDS },
      { id: 2, app: "Browser", layer: 0, bounds: { x: 100, y: 0, width: 800, height: 600 } },
    ],
    hand: () => ({ shift: false, pressed: false, clicks: 0 }),
    scroll: () => {},
    neverActivate: () => {},
    capture: async (_area, ids) => {
      captured.push(ids);
      page.held += 1;
      const { shade } = page;
      return {
        width: 1_000,
        height: 600,
        pixels: async (_part, size) => Buffer.alloc(size.width * size.height * 4, shade),
        release: () => {
          page.held -= 1;
        },
      };
    },
  };
  const surface = {
    windowId: 7,
    bounds: BOUNDS,
    tell: (message) => told.push(message),
    letThrough: vi.fn(),
    compose: async (picture) => {
      composed.push(picture);
      return new Uint8Array(1);
    },
    hide: vi.fn(),
    close: vi.fn(),
  } satisfies DrawTalkSurface;
  const onEnd = vi.fn();
  const session = beginDrawTalk({
    surface,
    screen: Promise.resolve(screen),
    emit: (event) => events.push(event),
    onError: () => {},
    onEnd,
  });
  const draw = (x: number, at: number) => {
    session.receive({ type: "pen-down", at });
    session.receive({
      type: "stroke",
      stroke: { points: [x, 100, x + 50, 150], startedAt: at, endedAt: at + 200 },
    });
  };
  return { session, surface, onEnd, events, composed, told, captured, page, draw };
}

describe("beginDrawTalk", () => {
  it("numbers marks across pictures and takes a new picture once the screen has scrolled", async () => {
    const { session, events, composed, captured, page, draw } = setUp();
    draw(200, 1_000);
    draw(210, 1_500);
    draw(600, 6_000);
    await session.idle();
    session.receive({ type: "scroll", right: 0, down: 40 });
    page.shade = 200;
    draw(300, 12_000);
    session.receive({ type: "finish" });
    await session.idle();

    expect(composed.map(({ marks }) => marks.map(({ number }) => number))).toEqual([[1, 2], [3]]);
    expect(composed[0]?.marks[0]?.strokes).toHaveLength(2);
    expect(composed.map(({ area }) => area)).toEqual([
      { x: 100, y: 0, width: 800, height: 600 },
      { x: 100, y: 0, width: 800, height: 600 },
    ]);
    expect(events.at(-1)).toMatchObject({
      type: "finished",
      marks: [
        { number: 1, picture: 0, startedAt: 1_000, endedAt: 1_700 },
        { number: 2, picture: 0 },
        { number: 3, picture: 1 },
      ],
    });
    expect(captured.every((ids) => ids.length === 1 && ids[0] === 2)).toBe(true);
    expect(page.held).toBe(0);
  });

  it("puts a mark on a new picture when the screen changed by itself", async () => {
    const { session, composed, page, draw } = setUp();
    draw(200, 1_000);
    await session.idle();
    page.shade = 200;
    draw(600, 6_000);
    session.receive({ type: "finish" });
    await session.idle();
    expect(composed.map(({ marks }) => marks.map(({ number }) => number))).toEqual([[1], [2]]);
  });

  it("leaves with Escape at once and keeps nothing, even in the middle of a picture", async () => {
    const { session, surface, onEnd, events, composed, page, draw } = setUp();
    draw(200, 1_000);
    await session.idle();
    draw(600, 6_000);
    session.receive({ type: "leave" });
    expect(surface.close).toHaveBeenCalledOnce();
    expect(onEnd).toHaveBeenCalledOnce();
    await session.idle();
    session.receive({ type: "finish" });
    expect(events).toEqual([{ type: "cancelled" }]);
    expect(composed).toEqual([]);
    expect(page.held).toBe(0);
  });

  it("uncovers the screen when a picture cannot be taken", async () => {
    const { session, surface, onEnd, events } = setUp();
    session.fail(new Error("no picture"));
    await session.idle();
    expect(surface.close).toHaveBeenCalledOnce();
    expect(onEnd).toHaveBeenCalledOnce();
    expect(events).toEqual([{ type: "failed" }]);
  });
});
