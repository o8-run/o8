import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { createEdgeBar, EDGE_BAR_TIMING, type EdgePointer, isInReach } from "./edgeBar";

const { rest, nextRow, aim, fold, leave } = EDGE_BAR_TIMING;

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function setup() {
  const bar = createEdgeBar();
  const wait = (ms: number) => vi.advanceTimersByTime(ms);
  const move = (at: EdgePointer["at"], pointer: Partial<EdgePointer> = {}) =>
    bar.point({ x: 0, y: 0, held: false, row: null, at, ...pointer });
  const reach = () => {
    move("edge");
    wait(rest);
  };
  return { bar, wait, move, reach, phase: () => bar.state().phase, row: () => bar.state().row };
}

it("reaches less far over something in use, until the bar is out", () => {
  expect(isInReach(22, { out: false, over: false })).toBe(true);
  expect(isInReach(23, { out: false, over: false })).toBe(false);
  expect(isInReach(12, { out: false, over: true })).toBe(false);
  expect(isInReach(6, { out: false, over: true })).toBe(true);
  expect(isInReach(12, { out: true, over: true })).toBe(true);
});

describe("coming out", () => {
  it("comes once the pointer has stayed at the edge, moving or not", () => {
    const { wait, move, phase } = setup();
    move("edge");
    wait(rest - 1);
    move("edge", { y: 40 });
    expect(phase()).toBe("closed");
    wait(1);
    expect(phase()).toBe("out");
  });

  it("does not come when the pointer only passes, or leaves the window there", () => {
    const { bar, wait, move, phase } = setup();
    move("edge");
    wait(rest - 1);
    move("away");
    wait(rest);
    move("edge");
    bar.leave();
    wait(rest);
    expect(phase()).toBe("closed");
  });

  it("does not come while a button is held, nor after it until the pointer has been away", () => {
    const { wait, move, reach, phase } = setup();
    move("edge");
    move("edge", { held: true });
    wait(rest);
    reach();
    expect(phase()).toBe("closed");
    move("away");
    reach();
    expect(phase()).toBe("out");
  });

  it("does not come after a press at the edge", () => {
    const { bar, wait, move, phase } = setup();
    move("edge");
    bar.press(false);
    wait(rest);
    move("edge", { x: 4 });
    wait(rest);
    expect(phase()).toBe("closed");
  });
});

describe("going away", () => {
  it("goes a moment after the pointer has left, and stays when it comes back in time", () => {
    const { wait, move, reach, phase } = setup();
    reach();
    move("away");
    wait(fold - 1);
    move("bar");
    wait(fold);
    expect(phase()).toBe("out");
    move("away");
    wait(fold);
    expect(phase()).toBe("leaving");
    wait(leave);
    expect(phase()).toBe("closed");
  });

  it("goes at once after a press elsewhere, and not after one on it", () => {
    const { bar, reach, phase } = setup();
    reach();
    bar.press(true);
    expect(phase()).toBe("out");
    bar.press(false);
    expect(phase()).toBe("leaving");
  });

  it("closed with the pointer still at the edge, it comes back only after that went away", () => {
    const { bar, wait, move, reach, phase } = setup();
    reach();
    bar.close();
    wait(leave);
    reach();
    expect(phase()).toBe("closed");
    move("away");
    reach();
    expect(phase()).toBe("out");
  });

  it("brought out by the keyboard, it stays until the pointer has been on it", () => {
    const { bar, wait, move, phase } = setup();
    bar.open();
    move("away");
    wait(fold);
    expect(phase()).toBe("out");
    move("bar");
    move("away");
    wait(fold);
    expect(phase()).toBe("leaving");
  });

  it("stays while somebody writes in a card", () => {
    const { bar, wait, move, reach, phase, row } = setup();
    reach();
    bar.pick("bot:scout");
    bar.type(true);
    move("bar", { row: "symon" });
    wait(rest);
    move("away");
    wait(fold);
    expect([phase(), row()]).toEqual(["out", "bot:scout"]);
    bar.type(false);
    move("away");
    wait(fold);
    expect(phase()).toBe("leaving");
  });
});

describe("picking a row", () => {
  it("waits longer for the first row than for the next", () => {
    const { wait, move, reach, row } = setup();
    reach();
    move("bar", { row: "symon", y: 40 });
    wait(rest - 1);
    expect(row()).toBeNull();
    wait(1);
    expect(row()).toBe("symon");
    move("bar", { row: "needs", y: 80 });
    wait(nextRow);
    expect(row()).toBe("needs");
  });

  it("keeps the row while the pointer goes slantwise to its card", () => {
    const { bar, wait, move, reach, row } = setup();
    reach();
    bar.pick("bot:scout");
    move("bar", { row: "bot:scout", x: 100, y: 100 });
    for (let step = 1; step <= 4; step += 1) {
      move("bar", { row: "bot:writer", x: 100 + step * 20, y: 100 + step * 20 });
      wait(nextRow);
    }
    move("card", { x: 250, y: 200 });
    wait(aim);
    expect(row()).toBe("bot:scout");
  });

  it("turns to the row the pointer rests on, or turns down to, on the way to a card", () => {
    const { bar, wait, move, reach, row } = setup();
    reach();
    bar.pick("bot:scout");
    move("bar", { row: "bot:scout", x: 100, y: 100 });
    move("bar", { row: "bot:writer", x: 120, y: 120 });
    wait(aim - 1);
    expect(row()).toBe("bot:scout");
    wait(1);
    expect(row()).toBe("bot:writer");
    move("bar", { row: "project:a", x: 140, y: 150 });
    move("bar", { row: "project:a", x: 140, y: 160 });
    wait(nextRow);
    expect(row()).toBe("project:a");
  });

  it("remembers the last card for it to fade, over a row that has none", () => {
    const { bar, reach } = setup();
    reach();
    bar.pick("needs");
    bar.pick("symon");
    expect(bar.state()).toEqual({ phase: "out", row: "symon", card: "needs" });
  });
});
