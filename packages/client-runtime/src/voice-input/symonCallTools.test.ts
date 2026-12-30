import { describe, expect, it } from "vite-plus/test";

import { callLines, placeCalls, sortSymonNews } from "./symonCallTools.ts";

describe("callLines", () => {
  it("keeps both sides in order and drops empty turns", () => {
    expect(
      callLines([
        { user: " Book the tasting ", reply: "On it." },
        { user: null, reply: "" },
        { user: "", reply: "Done, Friday at 6." },
      ]),
    ).toEqual([
      { who: "You", text: "Book the tasting" },
      { who: "Symon", text: "On it." },
      { who: "Symon", text: "Done, Friday at 6." },
    ]);
  });

  it("keeps the end of a very long call and clips long lines", () => {
    const turns = Array.from({ length: 300 }, (_, i) => ({
      user: `q${i}`,
      reply: "x".repeat(5000),
    }));
    const lines = callLines(turns);
    expect(lines).toHaveLength(400);
    expect(lines.at(-1)?.text).toHaveLength(4000);
    expect(lines[0]).toEqual({ who: "You", text: "q100" });
  });
});

it("shows an answer that came during a call after the words that asked for it", () => {
  const call = (id: string, at: string) => ({ id, at, kind: "call" });
  const kept = [{ id: "before", at: "1" }, { id: "answer", at: "4" }, call("asked", "3")];
  const order = (messages: ReadonlyArray<{ id: string }>) => messages.map(({ id }) => id);
  expect(order(placeCalls([...kept, call("thanks", "5")]))).toEqual([
    "before",
    "asked",
    "answer",
    "thanks",
  ]);
  // The same call while it is still going reads the same.
  expect(order(placeCalls(kept.slice(0, 2), [call("asked", "3"), call("thanks", "5")]))).toEqual([
    "before",
    "asked",
    "answer",
    "thanks",
  ]);
});

it("tells a chat's result as news, never as the answer to what was asked last", () => {
  const symon = { from: "symon" as const, at: "1" };
  const errand = { threadId: "t1", title: "Count the files", project: "bookshop" };
  const { answers, notes } = sortSymonNews([
    { ...symon, seq: 1, id: "a", kind: "errand", text: "Nine files.", errand },
    { ...symon, seq: 2, id: "b", kind: "final", text: "Dinner is at eight." },
    { ...symon, seq: 3, id: "c", from: "me", text: "And the smallest?", errand },
  ]);
  expect(answers).toEqual(["Dinner is at eight."]);
  expect(notes).toHaveLength(1);
  expect(notes[0]).toContain("Nine files.");
});
