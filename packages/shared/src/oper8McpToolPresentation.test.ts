import { describe, expect, it } from "vite-plus/test";

import {
  OPER8_MCP_TOOL_NAMES,
  resolveOper8McpSummaryAction,
  resolveOper8McpToolPresentation,
} from "./oper8McpToolPresentation.ts";

describe("resolveOper8McpToolPresentation", () => {
  it("recognizes every oper8 tool across provider prefixes and completion suffixes", () => {
    for (const tool of OPER8_MCP_TOOL_NAMES) {
      const presentation = resolveOper8McpToolPresentation(tool);
      for (const prefix of [
        "mcp__oper8-app__",
        "mcp__oper8_app__",
        "mcp__oper8__",
        "oper8-app.",
        "oper8.",
        "oper8-app-direct.",
        "mcp__oper8_app_direct__",
        "oper8_app/",
        "oper8:",
        "mcp_oper8-app_",
        "oper8 ",
        "oper8-app · ",
      ]) {
        expect(resolveOper8McpToolPresentation(`${prefix}${tool} completed`), tool).toEqual(
          presentation,
        );
      }
      expect(resolveOper8McpToolPresentation(`mcp__another-server__${tool}`), tool).toBeNull();
    }
  });
});

describe("resolveOper8McpSummaryAction", () => {
  it("summarizes an action tool by the action each call ran", () => {
    expect(resolveOper8McpSummaryAction("mcp__oper8-app__oper8_queue", { action: "list" })).toBe(
      "queue-list",
    );
    expect(resolveOper8McpSummaryAction("oper8_queue", { action: "edit" })).toBe("queue-edit");
    expect(resolveOper8McpSummaryAction("oper8_thread_transfer", { action: "status" })).toBe(
      "thread-transfers",
    );
    expect(resolveOper8McpSummaryAction("oper8_thread_configure", {})).toBe("thread-configuration");
    expect(
      resolveOper8McpSummaryAction("oper8_thread_configure", {
        toolName: "oper8_thread_configure",
        args: { modelSelection: { provider: "codex", model: "gpt-5" } },
      }),
    ).toBe("thread-configure");
    expect(resolveOper8McpSummaryAction("schedule_task", { scheduledTaskId: "task-1" })).toBe(
      "schedule-update",
    );
    expect(resolveOper8McpSummaryAction("delegate_task", { task: "x" })).toBe("delegate");
  });
});
