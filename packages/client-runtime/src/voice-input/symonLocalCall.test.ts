import type { EnvironmentSymonTalkLine } from "@oper8/contracts/speech";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import { isGoodbye } from "./symonGoodbye.ts";
import { createSymonLocalCall, type SymonCallEars } from "./symonLocalCall.ts";
import { createSymonLockedTalk } from "./symonLockedTalk.ts";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

type Answer = { text: string; calls: { id: string; name: string; arguments: string }[] };

function place(
  answers: ReadonlyArray<Answer>,
  button?: { readonly earlier?: ReadonlyArray<{ ms: number; level: number }> },
  pushToTalk = false,
) {
  let handlers: Parameters<SymonCallEars["start"]>[0] | null = null;
  let level = 0;
  let over = 0;
  let said = 0;
  let id = 0;
  let open = true;
  let due = false;
  const onHangUp = vi.fn();
  const phases: string[] = [];
  const asked: EnvironmentSymonTalkLine[][] = [];
  const spoken: string[] = [];
  const events: Record<string, unknown>[] = [];
  const ears = {
    start: vi.fn((next: Parameters<SymonCallEars["start"]>[0]) => void (handlers = next)),
    finish: vi.fn(),
    cancel: vi.fn(() => void (handlers = null)),
    isOpen: () => open,
    level: () => level,
    levelOver: () => over,
    ...(button?.earlier ? { earlier: () => button.earlier ?? null } : {}),
  };
  const voice = { pause: vi.fn(), resume: vi.fn() };
  let endSpeech: () => void = () => {};
  const call = createSymonLocalCall({
    ears,
    mouth: {
      ...voice,
      level: () => 0.5,
      said: () => said,
      speak: (text, signal, onStart) => {
        spoken.push(text);
        onStart();
        return new Promise((resolve) => {
          endSpeech = resolve;
          signal.addEventListener("abort", () => resolve());
        });
      },
    },
    talk: async (lines) => {
      asked.push([...lines]);
      return answers[asked.length - 1] ?? { text: "", calls: [] };
    },
    newId: () => `id-${++id}`,
    onEvent: (event) => void events.push(event),
    onPhase: (phase) => void phases.push(phase),
    onFail: () => {},
    pushToTalk,
    handsFree: button && {
      goodbye: "Bye.",
      quiet: "I'll hang up now.",
      quietMostMs: 60_000,
      isAnswerDue: () => due,
      answerDueMostMs: 300_000,
      onHangUp,
    },
  });
  const talk = async (room = 0.02) => {
    level = room;
    await vi.advanceTimersByTimeAsync(4000);
    // A loud room is taken for talking once, until its hum is known.
    if (ears.finish.mock.calls.length > 0) handlers?.onHeard("");
    await vi.advanceTimersByTimeAsync(0);
    level = 0.5;
    await vi.advanceTimersByTimeAsync(1000);
    level = room;
    ears.finish.mockClear();
    await vi.advanceTimersByTimeAsync(1300);
    expect(ears.finish).toHaveBeenCalled();
    ears.finish.mockClear();
  };
  return {
    call,
    ears,
    voice,
    asked,
    spoken,
    onHangUp,
    setDue: (next: boolean) => void (due = next),
    types: () => events.map((event) => event.type),
    finishSpeaking: async () => {
      endSpeech();
      await vi.advanceTimersByTimeAsync(0);
    },
    /** Talks over him in a room where his own voice also reaches the microphone. */
    talkOver: async (words: string, saidSoFar: number) => {
      over = 0.2;
      await vi.advanceTimersByTimeAsync(4000);
      expect(voice.pause).not.toHaveBeenCalled();
      over = 0.7;
      await vi.advanceTimersByTimeAsync(600);
      expect(voice.pause).toHaveBeenCalledTimes(1);
      said = saidSoFar;
      over = 0.2;
      level = 0.02;
      await vi.advanceTimersByTimeAsync(1300);
      expect(ears.finish).toHaveBeenCalled();
      handlers?.onHeard(words);
      await vi.advanceTimersByTimeAsync(0);
    },
    talk,
    phases,
    setOpen: (next: boolean) => void (open = next),
    /** Starts talking and does not stop. */
    start: async () => {
      await vi.advanceTimersByTimeAsync(1000);
      level = 0.5;
      await vi.advanceTimersByTimeAsync(1000);
    },
    hear: async (words: string) => {
      handlers?.onHeard(words);
      await vi.advanceTimersByTimeAsync(0);
    },
    /** Talks for a second, goes quiet, and has the words come back. */
    say: async (words: string, room?: number) => {
      await talk(room);
      const heard = handlers;
      heard?.onHeard(words);
      await vi.advanceTimersByTimeAsync(0);
    },
  };
}

it("answers in a room that is never quiet", async () => {
  const line = place([{ text: "Two things are due.", calls: [] }]);
  await line.say("What is due?", 0.2);
  expect(line.asked[0]).toEqual([{ role: "user", text: "What is due?" }]);
  line.call.close();
});

it("listens again when the words never come back", async () => {
  const line = place([]);
  await line.talk();
  expect(line.ears.start).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(22_000);
  expect(line.ears.cancel).toHaveBeenCalled();
  expect(line.ears.start).toHaveBeenCalledTimes(2);
  line.call.close();
});

it("listens for a sentence, answers it aloud, and listens again only once it was said", async () => {
  const line = place([{ text: "Two things are due.", calls: [] }]);
  await line.say("What is due?");
  expect(line.asked[0]).toEqual([{ role: "user", text: "What is due?" }]);
  expect(line.spoken).toEqual(["Two things are due."]);
  expect(line.ears.start).toHaveBeenCalledTimes(1);
  await line.finishSpeaking();
  expect(line.ears.start).toHaveBeenCalledTimes(2);
  expect(line.types().at(-1)).toBe("response.done");
  line.call.close();
});

it("keeps words said during a lookup until its answer is back, after the lookup in the record", async () => {
  const lookup = { id: "c1", name: "ask_symon", arguments: "{}" };
  const line = place([
    { text: "Checking.", calls: [lookup] },
    { text: "Lisl said yes.", calls: [] },
  ]);
  await line.say("Did Lisl reply?");
  await line.finishSpeaking();
  await line.say("Also the florist.");
  expect(line.asked).toHaveLength(1);
  line.call.send({
    type: "conversation.item.create",
    item: { type: "function_call_output", call_id: "c1", output: "Yes" },
  });
  line.call.send({ type: "response.create" });
  await vi.advanceTimersByTimeAsync(0);
  expect(line.asked[1]?.slice(1)).toEqual([
    { role: "assistant", text: "Checking.", calls: [lookup] },
    { role: "tool", id: "c1", name: "ask_symon", text: "Yes" },
    { role: "user", text: "Also the florist." },
  ]);
  line.call.close();
});

it("stops talking when interrupted, and stays quiet while muted", async () => {
  const line = place([{ text: "A long story.", calls: [] }]);
  await line.say("Tell me a story");
  line.call.send({ type: "response.cancel" });
  await vi.advanceTimersByTimeAsync(0);
  expect(line.ears.start).toHaveBeenCalledTimes(2);
  line.call.setMicEnabled(false);
  expect(line.ears.cancel).toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(5000);
  expect(line.ears.start).toHaveBeenCalledTimes(2);
  line.call.setMicEnabled(true);
  expect(line.ears.start).toHaveBeenCalledTimes(3);
  line.call.close();
});

it("takes muting in the middle of talking as being done, and answers while muted", async () => {
  const line = place([{ text: "Two things are due.", calls: [] }]);
  await line.start();
  line.call.setMicEnabled(false);
  expect(line.ears.finish).toHaveBeenCalledTimes(1);
  await line.hear("What is due?");
  expect(line.asked[0]).toEqual([{ role: "user", text: "What is due?" }]);
  await line.finishSpeaking();
  expect(line.phases.at(-1)).toBe("listening");
  expect(line.ears.start).toHaveBeenCalledTimes(1);
  line.call.setMicEnabled(true);
  expect(line.ears.start).toHaveBeenCalledTimes(2);
  line.call.close();
});

it("lets only the key end a sentence, and answers two presses together", async () => {
  const line = place([{ text: "Both are on Friday now.", calls: [] }], undefined, true);
  await vi.advanceTimersByTimeAsync(20_000);
  expect(line.ears.finish).not.toHaveBeenCalled();
  line.call.setMicEnabled(false);
  expect(line.ears.finish).toHaveBeenCalledTimes(1);
  line.call.setMicEnabled(true);
  await line.hear("What is due?");
  expect(line.asked).toEqual([]);
  line.call.setMicEnabled(false);
  expect(line.ears.finish).toHaveBeenCalledTimes(2);
  await line.hear("Move both to Friday");
  expect(line.asked).toEqual([
    [
      { role: "user", text: "What is due?" },
      { role: "user", text: "Move both to Friday" },
    ],
  ]);
  expect(line.spoken).toEqual(["Both are on Friday now."]);
  line.call.close();
});

it("says it is their turn only once the microphone is open", async () => {
  const line = place([]);
  line.setOpen(false);
  await vi.advanceTimersByTimeAsync(500);
  expect(line.phases).toEqual([]);
  line.setOpen(true);
  await vi.advanceTimersByTimeAsync(100);
  expect(line.phases).toEqual(["listening"]);
  line.call.close();
});

it("gives way when talked over, and remembers only what was heard", async () => {
  const line = place([
    { text: "The florist wants an answer, and the band is booked.", calls: [] },
    { text: "Sure.", calls: [] },
  ]);
  await line.say("What is new?");
  await line.talkOver("Wait, which florist?", 27);
  expect(line.voice.resume).not.toHaveBeenCalled();
  expect(line.asked[1]?.slice(1)).toEqual([
    { role: "assistant", text: "The florist wants an answer..." },
    { role: "user", text: expect.stringMatching(/cut you off.*Wait, which florist\?$/) },
  ]);
  const types = line.types();
  expect(types.indexOf("response.done")).toBeLessThan(
    types.lastIndexOf("input_audio_buffer.committed"),
  );
  line.call.close();
});

it.each(["", "Mm-hmm.", "wants an answer, and the band"])(
  "goes on with his sentence when what he heard was %j",
  async (words) => {
    const line = place([
      { text: "The florist wants an answer, and the band is booked.", calls: [] },
    ]);
    await line.say("What is new?");
    await line.talkOver(words, 10);
    expect(line.voice.resume).toHaveBeenCalledTimes(1);
    expect(line.asked).toHaveLength(1);
    await line.finishSpeaking();
    expect(line.types().at(-1)).toBe("response.done");
    line.call.close();
  },
);

const pieces = (seconds: number, level: number) =>
  Array.from({ length: seconds * 50 }, () => ({ ms: 20, level }));

it("answers what was said before the call began, without waiting for more", async () => {
  const line = place([{ text: "Two things are due.", calls: [] }], {
    earlier: [...pieces(0.5, 0.02), ...pieces(1, 0.5), ...pieces(2, 0.02)],
  });
  await vi.advanceTimersByTimeAsync(100);
  expect(line.ears.finish).toHaveBeenCalledTimes(1);
  await line.hear("What is due?");
  expect(line.spoken).toEqual(["Two things are due."]);
  line.call.close();
});

it("hears out a sentence that was still going when the call began", async () => {
  const line = place([], { earlier: [...pieces(0.5, 0.02), ...pieces(1, 0.5)] });
  await vi.advanceTimersByTimeAsync(500);
  expect(line.phases).toEqual(["hearing"]);
  expect(line.ears.finish).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1000);
  expect(line.ears.finish).toHaveBeenCalledTimes(1);
  line.call.close();
});

it("hangs up on a goodbye once he said his own, unless they were not done", async () => {
  const line = place([{ text: "Sure.", calls: [] }], {});
  await line.say("Okay, thanks. Bye, Simon.");
  expect(line.asked).toEqual([]);
  expect(line.spoken).toEqual(["Bye."]);
  await line.talkOver("Wait, one more thing", 0);
  expect(line.onHangUp).not.toHaveBeenCalled();
  expect(line.asked).toHaveLength(1);
  await line.finishSpeaking();
  await line.say("Bye");
  await line.finishSpeaking();
  expect(line.onHangUp).toHaveBeenCalledTimes(1);
  line.call.close();
});

it("hangs up after a quiet stretch, and waits longer for an answer he promised", async () => {
  const line = place([], {});
  line.setDue(true);
  await vi.advanceTimersByTimeAsync(100_000);
  expect(line.spoken).toEqual([]);
  line.setDue(false);
  await vi.advanceTimersByTimeAsync(100);
  expect(line.spoken).toEqual(["I'll hang up now."]);
  await line.finishSpeaking();
  expect(line.onHangUp).toHaveBeenCalledTimes(1);
  line.call.close();
});

it.each([
  ["Bye bye.", true],
  ["By Simon.", true],
  ["That's all for now, talk to you later!", true],
  ["You can hang up now, thanks.", false],
  ["Say bye to Lisl for me", false],
  ["Goodbye is a sad word", false],
])("takes %j for a goodbye: %s", (said, expected) => {
  expect(isGoodbye(said)).toBe(expected);
});

it("keeps to the locked call until the phone is unlocked, then stays open", async () => {
  let isOpen = false;
  let answer: { text: string; needsUnlock?: boolean } = { text: "Rome wins.", needsUnlock: false };
  const talk = vi.fn(async (_lines: ReadonlyArray<EnvironmentSymonTalkLine>, _locked: boolean) => ({
    ...answer,
    calls: [{ id: "1", name: "ask_symon", arguments: "{}" }],
  }));
  const onUnlocked = vi.fn();
  const phone = createSymonLockedTalk({
    isUnlocked: async () => isOpen,
    talk,
    unlockFirst: "Unlock first.",
    onUnlocked,
  });
  const lines = [{ role: "user" as const, text: "Rome or Paris?" }];
  expect(await phone.talk(lines)).toEqual({ text: "Rome wins.", calls: [] });
  isOpen = true;
  await vi.advanceTimersByTimeAsync(5000);
  expect(onUnlocked).not.toHaveBeenCalled();

  isOpen = false;
  answer = { text: "Your florist wrote." };
  expect(await phone.talk(lines)).toEqual({ text: "Unlock first.", calls: [] });
  await vi.advanceTimersByTimeAsync(5000);
  expect(onUnlocked).not.toHaveBeenCalled();
  isOpen = true;
  await vi.advanceTimersByTimeAsync(5000);
  expect(onUnlocked).toHaveBeenCalledTimes(1);

  isOpen = false;
  expect((await phone.talk(lines)).calls).toHaveLength(1);
  expect(talk.mock.calls.map(([, locked]) => locked)).toEqual([true, true, false]);
  phone.close();
});
