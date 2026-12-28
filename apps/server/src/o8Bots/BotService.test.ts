import { ProjectId, ThreadId } from "@oper8/contracts/baseSchemas";
import {
  extractRememberCommand,
  normalizeBotHandle,
  O8BotId,
  selectBotMemoriesForContext,
  type O8Bot,
  type O8BotMemory,
} from "@oper8/contracts/o8Bots";
import { assert, describe, it } from "@effect/vitest";

import { formatBotTurnContext } from "./BotService.ts";

function makeMemory(
  id: string,
  owner: "user" | "bot",
  text: string,
  updatedAt: string,
): O8BotMemory {
  return {
    id,
    botId: O8BotId.make("bot-1"),
    owner,
    text,
    createdAt: updatedAt,
    updatedAt,
  };
}

const sampleBot: O8Bot = {
  id: O8BotId.make("bot-1"),
  name: "Release Helper",
  handle: "release-helper",
  instructions: "Check changelogs and release tags before shipping.",
  projectId: ProjectId.make("proj-1"),
  threadId: ThreadId.make("thread-1"),
  modelSelection: null,
  runtimeMode: "full-access",
  memoryMode: "managed_by_o8",
  avatar: { color: "#2a3ff0", glyph: "RH" },
  archivedAt: null,
  createdAt: "2026-12-14T12:00:00.000Z",
  updatedAt: "2026-12-14T12:00:00.000Z",
};

describe("o8Bots contracts & context", () => {
  it("normalizes handles and parses Remember: commands", () => {
    assert.strictEqual(normalizeBotHandle("@Release Helper!"), "release-helper");
    assert.strictEqual(
      extractRememberCommand("Remember: always target o8/desktop"),
      "always target o8/desktop",
    );
    assert.strictEqual(extractRememberCommand("remember without colon"), null);
  });

  it("prioritizes user memories before bot memories within the context budget", () => {
    const memories = [
      makeMemory("b1", "bot", "B".repeat(90), "2026-12-14T12:05:00.000Z"),
      makeMemory("u1", "user", "U".repeat(90), "2026-12-14T12:01:00.000Z"),
      makeMemory("b2", "bot", "C".repeat(90), "2026-12-14T12:06:00.000Z"),
    ];
    const selected = selectBotMemoriesForContext(memories, 240);
    assert.deepStrictEqual(
      selected.included.map((m) => m.id),
      ["u1", "b2"],
    );
    assert.strictEqual(selected.omittedCount, 1);
  });

  it("omits oper8 memory block when memory mode is managed_by_agent", () => {
    const o8Context = formatBotTurnContext(sampleBot, [
      makeMemory("u1", "user", "Prefer short PR descriptions", "2026-12-14T12:00:00.000Z"),
    ]);
    assert.include(o8Context, "Prefer short PR descriptions");
    assert.include(o8Context, "o8_bot_remember");

    const agentManaged = formatBotTurnContext({ ...sampleBot, memoryMode: "managed_by_agent" }, [
      makeMemory("u1", "user", "Should not appear", "2026-12-14T12:00:00.000Z"),
    ]);
    assert.notInclude(agentManaged, "Should not appear");
    assert.include(agentManaged, "managed by the agent itself");
  });
});
