import type { O8CanvasAction, O8CanvasPane, O8CanvasResult } from "@oper8/contracts/o8Canvas";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { findChat, setUpCanvas } from "./symonCanvas.ts";

const chats = [
  { id: "t1", title: "Fix the payments webhook", project: "shop" },
  { id: "t2", title: "Payments", project: "shop" },
  { id: "oper8", title: "Landing page copy", project: "site" },
];

it("finds the chat a person means from the words that were heard", () => {
  const found = (name: string) => findChat(chats, name)?.id ?? null;
  expect(found("Payments")).toBe("t2");
  expect(found("the webhook one")).toBe("t1");
  expect(found("copy landing")).toBe("oper8");
  expect(found("site page")).toBe("oper8");
  expect(found("the chat")).toBe(null);
  expect(found("taxes")).toBe(null);
});

/** A window that does as asked, placing each new pane to the right. */
function fakeWindow(panes: Array<O8CanvasPane>) {
  const asked: Array<string> = [];
  const place = (pane: Pick<O8CanvasPane, "pane" | "kind" | "threadId">) =>
    panes.push({ ...pane, x: panes.length * 100, y: 0, width: 100, height: 100 });
  const run = (asker: string | null, action: O8CanvasAction) =>
    Effect.sync((): O8CanvasResult => {
      if (action._tag === "goTo")
        panes[0] = { ...panes[0]!, pane: "main", kind: "thread", threadId: action.threadId };
      if (action._tag === "close")
        panes.splice(
          panes.findIndex(({ pane }) => pane === action.pane),
          1,
        );
      if (action._tag === "open" && action.shown._tag === "thread")
        place({ pane: action.shown.threadId, kind: "thread", threadId: action.shown.threadId });
      if (action._tag === "open" && action.shown._tag === "tool")
        place({ pane: `card-${panes.length}`, kind: action.shown.tool, threadId: asker as never });
      if (action._tag !== "list") asked.push(action._tag);
      return { error: null, layout: "tiled", panes: [...panes], saved: [] } as O8CanvasResult;
    });
  return { asked, run };
}

it.effect("replaces what is up with only what was named, and says what it could not find", () =>
  Effect.gen(function* () {
    const window = fakeWindow([
      { pane: "main", kind: "thread", threadId: "oper8" as never, x: 0, y: 0, width: 1, height: 1 },
      { pane: "old", kind: "notes", threadId: "oper8" as never, x: 1, y: 0, width: 1, height: 1 },
    ]);
    const { ok, text } = yield* setUpCanvas(
      JSON.stringify({
        show: [
          { what: "chat", name: "webhook" },
          { what: "changes", name: "webhook" },
          { what: "chat", name: "taxes" },
        ],
        only: true,
      }),
      chats,
      window.run,
    );
    expect(window.asked).toEqual(["goTo", "close", "open", "open", "tidy"]);
    expect(ok).toBe(false);
    expect(text).toContain('No open chat matches "taxes"');
    expect(text).toContain(
      'left to right: the chat "Fix the payments webhook"; changes of "Fix the payments webhook".',
    );
  }),
);

it.effect("clears all but the open chat, but nothing when what was asked for was not found", () =>
  Effect.gen(function* () {
    const window = fakeWindow([
      { pane: "main", kind: "thread", threadId: "oper8" as never, x: 0, y: 0, width: 1, height: 1 },
      {
        pane: "old",
        kind: "terminal",
        threadId: "oper8" as never,
        x: 1,
        y: 0,
        width: 1,
        height: 1,
      },
    ]);
    const ask = (setup: object) => setUpCanvas(JSON.stringify(setup), chats, window.run);
    yield* ask({ show: [{ what: "chat", name: "taxes" }], only: true });
    expect(window.asked).toEqual([]);
    const { text } = yield* ask({ only: true });
    expect(window.asked).toEqual(["close", "tidy"]);
    expect(text).toContain('Before this it held: the chat "Landing page copy"; terminal of');
  }),
);

it.effect("closes the open chat by letting the next one take its place", () =>
  Effect.gen(function* () {
    const window = fakeWindow([
      { pane: "main", kind: "thread", threadId: "oper8" as never, x: 0, y: 0, width: 1, height: 1 },
      { pane: "t1", kind: "thread", threadId: "t1" as never, x: 1, y: 0, width: 1, height: 1 },
    ]);
    yield* setUpCanvas(JSON.stringify({ close: [{ what: "chat" }] }), chats, window.run);
    expect(window.asked).toEqual(["goTo"]);
  }),
);
