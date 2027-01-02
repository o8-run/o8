import { expect, it, vi } from "vite-plus/test";

import { createSymonCallSession, SymonCallFailed, type SymonCallLine } from "./symonCallSession.ts";

type Options = Parameters<typeof createSymonCallSession>[0];

const named =
  (name: string) =>
  (_prepared: unknown, ...args: unknown[]) => ({ name, args });
const requests = {
  ask: named("ask"),
  bot: named("bot"),
  log: named("log"),
  live: named("live"),
  messages: named("messages"),
  quick: named("quick"),
} as unknown as NonNullable<Options["requests"]>;

function place(change: Partial<Options> = {}) {
  let ids = 0;
  let seq = 0;
  let messages: Array<Record<string, unknown>> = [];
  let waiting: string[] = [];
  const made: Array<{ name: string; args: unknown[] }> = [];
  const sent: Array<Record<string, unknown>> = [];
  const told = Promise.withResolvers<void>();
  const asked = Promise.withResolvers<void>();
  const news = Promise.withResolvers<void>();
  let handlers: Parameters<Options["openLive"]>[0] | undefined;
  const line: SymonCallLine = {
    send: (event) => {
      sent.push(event);
      told.resolve();
    },
    levels: async () => null,
    setMicEnabled: vi.fn(),
    close: vi.fn(),
  };
  let readsLost = 0;
  const answers: Record<string, (args: any[]) => unknown> = {
    live: () => ({ billing: "chatgpt" }),
    messages: ([after]) => {
      if (readsLost-- > 0) throw new Error("The computer did not answer.");
      return { messages: messages.filter((message) => Number(message.seq) > after), waiting };
    },
    ask: ([id]) => {
      waiting.push(id);
      asked.resolve();
    },
  };
  const session = createSymonCallSession({
    prepared: {} as Options["prepared"],
    run: (async (request: unknown) => {
      const { name, args } = request as { name: string; args: unknown[] };
      made.push({ name, args });
      return answers[name]?.(args);
    }) as Options["run"],
    requests,
    voice: "live",
    watch: () => ({ next: () => news.promise }),
    newId: () => `id-${++ids}`,
    callId: "call-1",
    onRead: () => {},
    openLive: async (input) => {
      handlers = input;
      return line;
    },
    openLocal: async (input) => {
      input.onOpen();
      return line;
    },
    ...change,
  });
  return {
    session,
    line,
    made,
    sent,
    loseNextRead: () => void (readsLost = 1),
    /** Something was told to the voice. */
    told: told.promise,
    asked: asked.promise,
    open: async () => {
      await session.start();
      handlers?.onOpen();
    },
    event: (event: Record<string, unknown>) => handlers?.onEvent(event),
    says: (text: string) => {
      const item_id = `said-${++ids}`;
      handlers?.onEvent({ type: "input_audio_buffer.committed", item_id });
      handlers?.onEvent({
        type: "conversation.item.input_audio_transcription.completed",
        item_id,
        transcript: text,
      });
    },
    replies: (text: string) => {
      handlers?.onEvent({ type: "response.created" });
      handlers?.onEvent({ type: "response.output_audio_transcript.delta", delta: text });
      handlers?.onEvent({ type: "response.done" });
    },
    answer: (text: string) => {
      waiting = [];
      messages = [...messages, { seq: ++seq, id: `s${seq}`, from: "symon", kind: "final", text }];
      news.resolve();
    },
  };
}

it("keeps both sides of the call and saves them once when it ends", async () => {
  const call = place();
  await call.open();
  call.says("What is due?");
  call.event({ type: "response.created" });
  for (const [item_id, delta] of [
    ["a", "Two "],
    ["a", "things."],
    ["b", "Rent first."],
  ])
    call.event({ type: "response.output_audio_transcript.delta", item_id, delta });
  call.event({ type: "response.done" });
  await call.session.end();
  await call.session.end();
  const logs = call.made.filter(({ name }) => name === "log");
  expect(logs).toHaveLength(1);
  expect(logs[0]?.args[0]).toMatchObject({
    requestId: "call-1",
    lines: [
      { who: "You", text: "What is due?" },
      { who: "Symon", text: "Two things. Rent first." },
    ],
  });
  expect(call.line.close).toHaveBeenCalledTimes(1);
});

it("gives his brain's answer back to the voice, in the same turn", async () => {
  const call = place();
  await call.open();
  call.says("Did Lisl reply?");
  call.replies("Checking.");
  call.event({
    type: "response.function_call_arguments.done",
    call_id: "c1",
    name: "ask_symon",
    arguments: '{"request":"Did Lisl reply?"}',
  });
  expect(call.session.getState().asking).toBe(true);
  call.answer("Lisl said yes.");
  await call.told;
  expect(call.sent[0]).toMatchObject({ item: { call_id: "c1", output: "Lisl said yes." } });
  call.replies("She said yes.");
  expect(call.session.getState().turns.map(({ reply }) => reply)).toEqual([
    "Checking. She said yes.",
  ]);
  expect(call.session.isOwnRequest("me:id-2")).toBe(true);
  await call.session.end();
});

it("never takes an old answer for the new one when it could not read the old ones at first", async () => {
  const call = place();
  call.answer("The answer from yesterday.");
  call.loseNextRead();
  await call.open();
  call.event({
    type: "response.function_call_arguments.done",
    call_id: "c1",
    name: "ask_symon",
    arguments: '{"request":"What is due?"}',
  });
  await call.asked;
  expect(call.made.map(({ name }) => name)).toEqual(["live", "messages", "messages", "ask"]);
  await call.session.end();
});

it("goes to the free voice when the live one cannot open, but not without a microphone", async () => {
  const refused = place({ openLive: () => Promise.reject(new Error("refused")) });
  await refused.session.start();
  expect(refused.session.getState()).toMatchObject({
    phase: "live",
    voice: "kokoro",
    fellBack: true,
  });
  await refused.session.end();

  const deaf = place({
    openLive: () => Promise.reject(new SymonCallFailed({ reason: "microphone" })),
  });
  await deaf.session.start();
  expect(deaf.session.getState()).toMatchObject({ phase: "ended", failure: "microphone" });
});

const asksToMerge = (call: ReturnType<typeof place>) =>
  call.event({
    type: "response.function_call_arguments.done",
    call_id: "q1",
    name: "show_question",
    arguments: '{"question":"Merge the Windows fix?","yes":"Merge"}',
  });
const words = (sent: ReadonlyArray<Record<string, unknown>>) => JSON.stringify(sent);

it("shows his question until its button is pressed, and keeps the press as said", async () => {
  const call = place({ showsQuestions: true });
  await call.open();
  call.says("Anything waiting?");
  call.event({ type: "response.created" });
  asksToMerge(call);
  await call.told;
  expect(call.session.getState().question).toEqual({
    text: "Merge the Windows fix?",
    yes: "Merge",
  });
  // He is still talking when they press, so he stops first and is told after.
  call.sent.length = 0;
  call.event({ type: "output_audio_buffer.started" });
  call.session.answer(true);
  expect(call.sent.map(({ type }) => type)).toEqual([
    "response.cancel",
    "output_audio_buffer.clear",
  ]);
  call.event({ type: "response.done" });
  expect(words(call.sent)).toContain("Merge the Windows fix?");
  call.replies("Merged.");
  expect(call.session.getState().question).toBeNull();
  await call.session.end();
  expect(
    words(call.made.filter(({ name }) => name === "log").flatMap(({ args }) => args) as never),
  ).toContain('"who":"You","text":"Merge."');
});

it("takes the question away once they say something after it, not for words from before", async () => {
  const call = place({ showsQuestions: true });
  await call.open();
  call.event({ type: "input_audio_buffer.committed", item_id: "before" });
  asksToMerge(call);
  await call.told;
  const heard = (item_id: string, transcript: string) =>
    call.event({
      type: "conversation.item.input_audio_transcription.completed",
      item_id,
      transcript,
    });
  heard("before", "Anything waiting?");
  expect(call.session.getState().question).not.toBeNull();
  call.says("Yes, go ahead.");
  expect(call.session.getState().question).toBeNull();
});

it("tells him to ask out loud on a device that shows no question", async () => {
  const call = place();
  await call.open();
  asksToMerge(call);
  await call.told;
  expect(call.session.getState().question).toBeNull();
  expect(words(call.sent)).toContain("Ask it out loud");
});
