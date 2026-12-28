import { describe, expect, it } from "vite-plus/test";

import { loopCommandPrompt, parseLoopCommand } from "./loopCommand.ts";

const parse = (text: string) => parseLoopCommand({ text, attachments: [] });

describe("parseLoopCommand", () => {
  it("reads the interval the way Claude Code does", () => {
    expect(parse("/loop 5m /babysit-prs")).toEqual({
      type: "fixed",
      everyMs: 300_000,
      prompt: "/babysit-prs",
    });
    expect(parse("/loop run tests every 2 hours")).toEqual({
      type: "fixed",
      everyMs: 7_200_000,
      prompt: "run tests",
    });
    expect(parse("/loop ping every 10s")).toEqual({
      type: "fixed",
      everyMs: 60_000,
      prompt: "ping",
    });
    expect(parse("/loop check every PR")).toEqual({ type: "dynamic", prompt: "check every PR" });
    expect(parse("/loop 5m")).toEqual({ type: "usage" });
    expect(parse("/loop")).toEqual({ type: "usage" });
    expect(parse("/loop stop")).toEqual({ type: "stop" });
    expect(parse("/looping")).toBeNull();
    expect(parseLoopCommand({ text: "/loop check", attachments: [{}] })).toBeNull();
  });

  it("keeps a self-paced loop on the task that woke it", () => {
    const prompt = loopCommandPrompt(
      { type: "dynamic", prompt: "check the deploy" },
      { threadId: "thread-1", now: "2026-12-15T10:00:00.000Z", scheduledTaskId: "task-1" as never },
    );
    expect(prompt).toContain('scheduledTaskId "task-1"');
    expect(prompt).toContain("check the deploy");
  });
});
