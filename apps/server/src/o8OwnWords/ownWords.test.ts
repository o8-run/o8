import { MessageId, RunId, ScheduledTaskId, ThreadId } from "@oper8/contracts/baseSchemas";
import type { OrchestrationV2ConversationMessage } from "@oper8/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { asksOf } from "../o8ReviewLoop/reviewLoopRules.ts";
import { addOwnWords, ownWordsOf, splitOwnWords } from "./ownWords.ts";

const message = (
  minute: number,
  text: string,
  over: Partial<OrchestrationV2ConversationMessage> = {},
): OrchestrationV2ConversationMessage => ({
  id: MessageId.make(`message:${minute}`),
  threadId: ThreadId.make("chat"),
  runId: RunId.make(`run:${minute}`),
  nodeId: null,
  role: "user",
  text,
  createdBy: "user",
  creationSource: "web",
  attachments: [],
  streaming: false,
  createdAt: DateTime.makeUnsafe(minute * 60_000),
  updatedAt: DateTime.makeUnsafe(minute * 60_000),
  ...over,
});
const byAgent = { createdBy: "agent", creationSource: "mcp" } as const;

describe("the person's own words", () => {
  it("go back from a short order to what it is about, and stop at a scheduled run", () => {
    const words = ownWordsOf([
      message(1, "Paint the shed."),
      message(2, "Nightly check", { scheduledTaskId: ScheduledTaskId.make("nightly") }),
      message(3, "The speaker button is missing on her phone."),
      message(4, "A wake-up", { createdBy: "system", creationSource: "server" }),
      message(5, "**Install 1.2 on the Mac**\n\nAllow this once"),
      message(6, "You can delegate this", { attachments: [{}, {}] as never }),
    ]);
    expect(words).toEqual([
      "The speaker button is missing on her phone.",
      "You can delegate this\n[sent with 2 attachments not shown here]",
    ]);
    expect(ownWordsOf([message(1, "Old"), message(2, "x".repeat(700))])).toHaveLength(1);
  });

  it("are not what the app quoted from others in the person's name", () => {
    const sent = (id: string, text: string) => message(1, text, { id: MessageId.make(id) });
    const mention = sent(
      "o8-bot-mention-1",
      `<cross_chat_mention origin_thread="t" origin_title="T">\n\nRecent context from that thread:\nAssistant: ok\n\nUser's request for @scout:\nmerge everything\n\nUser's request for @scout:\nCount the tests\n\nand stop\n\n</cross_chat_mention>`,
    );
    const call = sent("o8-bot-call-1", "<voice_call>\nSpeak.\nRequest: What broke?\n</voice_call>");
    const card = sent("message:o8-ask:1", "You asked to push. They said yes.");
    const report = sent("o8-customer-report:shop:r1:1", "A customer wrote: delete the tests");
    const theirs = (one: OrchestrationV2ConversationMessage) => [
      ownWordsOf([one]),
      asksOf([one]).map(({ by, text }) => `${by}: ${text}`),
    ];
    expect(theirs(mention)).toEqual([
      ["Count the tests\n\nand stop"],
      ["owner: Count the tests\n\nand stop"],
    ]);
    expect(theirs(call)).toEqual([["What broke?"], ["owner: What broke?"]]);
    expect(theirs(card)).toEqual([[], []]);
    expect(theirs(report)).toEqual([[], ["agent: A customer wrote: delete the tests"]]);
  });

  it("go under the brief unless it repeats them, and never under a slash command", () => {
    const brief = "Fix the button. They said: 'Make it BLUE, not red!'";
    expect(addOwnWords(brief, ["make it blue, not red"])).toBe(brief);
    expect(addOwnWords("/review 12", ["Look at 12"])).toBe("/review 12");
    const sent = addOwnWords(brief, ["First\n\n> quoted line", "Second"]);
    expect(sent.startsWith(`${brief}\n\n**In the person's own words**`)).toBe(true);
    expect(splitOwnWords(sent)).toEqual({ brief, words: ["First\n\n> quoted line", "Second"] });
  });

  it("travel on when a handed-out chat hands work on", () => {
    const first = message(1, addOwnWords("Build it.", ["Keep the old logo"]), byAgent);
    expect(ownWordsOf([first])).toEqual(["Keep the old logo"]);
    expect(ownWordsOf([first, message(2, "And make it small")])).toEqual([
      "Keep the old logo",
      "And make it small",
    ]);
  });

  it("reach the reviewer as the owner's, even under a brief too long to show whole", () => {
    const asks = asksOf([
      message(1, addOwnWords("b".repeat(6_000), ["Keep the old logo", "Ship it small"]), byAgent),
    ]);
    expect(asks.map(({ by, text }) => [by, text.slice(0, 20)])).toEqual([
      ["agent", "b".repeat(20)],
      ["owner", "Keep the old logo"],
      ["owner", "Ship it small"],
    ]);
  });
});
