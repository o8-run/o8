// oxlint-disable effecttsgo/global-date, oper8/no-untranslated-copy -- Clients run a call outside an Effect runtime, and its text is told to the voice model, which speaks the person's language.
import type { O8SymonVoice } from "@oper8/contracts/o8Symon";
import type { EnvironmentSymonLiveSession, EnvironmentSymonMessage } from "@oper8/contracts/speech";
import * as Schema from "effect/Schema";

import type { PreparedConnection } from "../connection/model.ts";
import type { RunEnvironmentSpeech } from "../readAloud.ts";
import {
  requestSymonAsk,
  requestSymonAskBot,
  requestSymonCallLog,
  requestSymonLive,
  requestSymonMessages,
  requestSymonQuick,
} from "./environment.ts";
import {
  callLines,
  isQuickTool,
  readBotRequest,
  readQuestion,
  readQuickRequest,
  readSymonRequest,
  sortSymonNews,
  SYMON_CALL_TOOLS,
} from "./symonCallTools.ts";
import type { SymonLocalCallPhase } from "./symonLocalCall.ts";

/** The device's end of a call, whichever voice is on it. */
export interface SymonCallLine {
  /** Sends one realtime event. */
  readonly send: (event: Record<string, unknown>) => void;
  /** Loudness of the microphone and of his voice, 0 to 1; null when the line reports none. */
  readonly levels: () => Promise<{ readonly mic: number; readonly symon: number } | null>;
  readonly setMicEnabled: (enabled: boolean) => void;
  readonly close: () => void;
}

/** Why a call could not start or went on no longer. */
const SymonCallFailure = Schema.Literals(["microphone", "no-words", "no-answer", "dropped"]);
export type SymonCallFailure = typeof SymonCallFailure.Type;

export class SymonCallFailed extends Schema.TaggedError<SymonCallFailed>()("SymonCallFailed", {
  reason: SymonCallFailure,
}) {}
const isSymonCallFailed = Schema.is(SymonCallFailed);

export interface SymonCallTurn {
  readonly id: string;
  /** When it began, to place it among the conversation's messages. */
  readonly at: string;
  /** What the person said; null until its transcript arrives. */
  readonly user: string | null;
  readonly reply: string;
  readonly replyDone: boolean;
}

export interface SymonCallState {
  readonly phase: "connecting" | "live" | "ended";
  /** Set when it ended by itself. */
  readonly failure: SymonCallFailure | null;
  readonly voice: O8SymonVoice;
  /** The live voice could not open, so this call went to Kokoro by itself. */
  readonly fellBack: boolean;
  /** The live voice is paid for by an API key rather than the ChatGPT sign-in. */
  readonly billed: boolean;
  readonly turns: ReadonlyArray<SymonCallTurn>;
  /** What the person is saying right now, before it becomes a turn. */
  readonly saying: string;
  readonly speaking: boolean;
  readonly muted: boolean;
  /** His tools are looking something up for the call. */
  readonly asking: boolean;
  /** An answer is still coming, and he says it when it lands. */
  readonly working: boolean;
  /** On a local voice, whose turn it is. */
  readonly localPhase: SymonLocalCallPhase | null;
  /** What he needs their yes for, until they answer it out loud or with its button. */
  readonly question: { readonly text: string; readonly yes: string } | null;
  /** When they were connected. */
  readonly startedAt: string | null;
  /** A turn that went wrong while the call goes on; cleared by the next one that works. */
  readonly hiccup: "no-words" | "no-answer" | "no-voice" | null;
}

type LineHandlers = {
  readonly onOpen: () => void;
  readonly onEvent: (event: Record<string, unknown>) => void;
  readonly onFail: (reason: SymonCallFailure) => void;
};

/** Something to tell him: `text` for him, and what they pressed when that is why. */
interface Note {
  readonly text: string;
  readonly pressed?: string;
}

const ANSWER_WAIT_MS = 90_000;

/** What a call asks of Symon's machine. */
const SYMON_CALL_REQUESTS = {
  ask: requestSymonAsk,
  bot: requestSymonAskBot,
  log: requestSymonCallLog,
  live: requestSymonLive,
  messages: requestSymonMessages,
  quick: requestSymonQuick,
};

/**
 * A voice call with Symon, with no screen attached: it opens the line, keeps what was said, runs
 * the tools his voice calls, tells him about answers that land late, and saves the call when it
 * ends. The client brings the microphone and the speaker.
 */
export function createSymonCallSession(options: {
  readonly prepared: PreparedConnection;
  readonly run: RunEnvironmentSpeech;
  readonly requests?: typeof SYMON_CALL_REQUESTS;
  readonly voice: O8SymonVoice;
  /** Resolves when his conversation has something new to read. */
  readonly watch: () => { readonly next: () => Promise<void> };
  readonly newId: () => string;
  /** Names the saved call, whose messages in the conversation start with `call:<id>`. */
  readonly callId: string;
  /** Brings the canvas on screen, on a client that has one, before he arranges it. */
  readonly showCanvas?: () => Promise<void>;
  /** Whether this client shows `question` with a button that calls `answer`. */
  readonly showsQuestions?: boolean;
  /** He told them about everything up to here. */
  readonly onRead: (seq: number) => void;
  /** What the call read of his conversation: all of it as it opens, then only what is new. */
  readonly onMessages?: (read: {
    readonly messages: ReadonlyArray<EnvironmentSymonMessage>;
    readonly isOpening: boolean;
    /** He still works on something they asked for. */
    readonly isWorking: boolean;
  }) => void;
  readonly openLive: (
    input: LineHandlers & { readonly session: typeof EnvironmentSymonLiveSession.Type },
  ) => Promise<SymonCallLine>;
  readonly openLocal: (
    input: LineHandlers & { readonly onPhase: (phase: SymonLocalCallPhase) => void },
  ) => Promise<SymonCallLine>;
}) {
  const { prepared, run, newId, requests = SYMON_CALL_REQUESTS } = options;
  let state: SymonCallState = {
    phase: "connecting",
    failure: null,
    voice: options.voice,
    fellBack: false,
    billed: false,
    turns: [],
    saying: "",
    speaking: false,
    muted: false,
    asking: false,
    working: false,
    localPhase: null,
    question: null,
    startedAt: null,
    hiccup: null,
  };
  const listeners = new Set<() => void>();
  const set = (change: Partial<SymonCallState>) => {
    state = { ...state, ...change };
    for (const listener of listeners) listener();
  };
  const now = () => new Date().toISOString();

  let line: SymonCallLine | null = null;
  let startedAt: string | null = null;
  let seenSeq = 0;
  let responding = false;
  // A reply that follows his own tool answer continues the same turn.
  let continuing = false;
  let speakingItem: string | undefined;
  let waiter: { readonly requestId: string; readonly answers: string[] } | null = null;
  const late = new Set<string>();
  const lateNotes: Note[] = [];
  /** What was heard so far when he asked; only words after it can answer him. */
  let askedAt = 0;
  // Handed over by his voice in words of its own, so the conversation leaves them out.
  const asked = new Set<string>();
  const isOver = () => state.phase === "ended";

  const updateTurn = (
    id: string | undefined,
    change: (turn: SymonCallTurn) => Partial<SymonCallTurn>,
  ) =>
    set({
      turns: state.turns.map((turn, index) =>
        (id === undefined ? index === state.turns.length - 1 : turn.id === id)
          ? { ...turn, ...change(turn) }
          : turn,
      ),
    });
  const addTurn = (id: string, user: string | null = null) =>
    set({
      turns: [...state.turns, { id, at: now(), user, reply: "", replyDone: false }],
    });

  const tellNow = ({ text, pressed }: Note) => {
    if (pressed) addTurn(newId(), pressed);
    responding = true;
    line?.send({
      type: "conversation.item.create",
      item: { type: "message", role: "system", content: [{ type: "input_text", text }] },
    });
    line?.send({ type: "response.create" });
  };
  const tell = (text: string) => {
    if (responding) lateNotes.push({ text });
    else tellNow({ text });
  };

  /** Their press on the question's button, which counts as saying it, and is kept as said. */
  const answer = (yes: boolean) => {
    const { question } = state;
    if (!question || isOver()) return;
    set({ question: null });
    const note = yes
      ? {
          pressed: `${question.yes}.`,
          text: `They pressed "${question.yes}" on the question you showed: "${question.text}" That is their yes to exactly this and nothing more. Go ahead with it, and say so in a few words.`,
        }
      : {
          pressed: "Not yet.",
          text: `They pressed "Not yet" on the question you showed: "${question.text}" Leave it alone, and say so in a few words.`,
        };
    if (responding) {
      // The rest of his sentence is no longer wanted; what they pressed is told once it stops.
      lateNotes.unshift(note);
      line?.send({ type: "response.cancel" });
    }
    if (state.voice === "live" && state.speaking) line?.send({ type: "output_audio_buffer.clear" });
    if (!responding) tellNow(note);
  };

  /** Reads his new messages once, handing finished answers to whoever waits. */
  const readAnswers = async (): Promise<ReadonlyArray<string> | null> => {
    const read = await run(requests.messages(prepared, seenSeq)).catch(() => null);
    if (!read || isOver()) return null;
    const { answers, notes } = sortSymonNews(read.messages);
    for (const { seq } of read.messages) seenSeq = Math.max(seenSeq, seq);
    options.onRead(seenSeq);
    options.onMessages?.({
      messages: read.messages,
      isOpening: false,
      isWorking: read.waiting.length > 0,
    });
    if (answers.length > 0) {
      if (waiter) waiter.answers.push(...answers);
      else
        tell(
          `Symon's brain just finished something they asked earlier. Its answer:\n\n${answers.join("\n\n")}\n\nTell them the gist now, briefly, in your own words.`,
        );
    }
    if (notes.length > 0)
      tell(
        `You just left them this in the app:\n\n${notes.join("\n\n")}\n\nTell them the gist now, briefly, in your own words.`,
      );
    return read.waiting;
  };

  let watchingLate = false;
  const watchLate = async () => {
    if (watchingLate) return;
    watchingLate = true;
    set({ working: true });
    const symon = options.watch();
    while (!isOver() && late.size > 0) {
      await symon.next();
      // Until the call is live there is nobody to tell.
      if (waiter || !startedAt || isOver()) continue;
      const waiting = await readAnswers();
      if (!waiting) continue;
      for (const id of late) if (!waiting.includes(id)) late.delete(id);
    }
    watchingLate = false;
    if (!isOver()) set({ working: false });
  };

  let resumed = false;
  /** Opens on where the conversation stands, and picks up what he was still working on. */
  const resume = async () => {
    const read = await run(requests.messages(prepared, 0)).catch(() => null);
    if (!read) return;
    resumed = true;
    seenSeq = read.messages.reduce((most, message) => Math.max(most, message.seq), seenSeq);
    for (const id of read.waiting) late.add(id);
    options.onMessages?.({
      messages: read.messages,
      isOpening: true,
      isWorking: read.waiting.length > 0,
    });
  };

  /** Hands a request to his brain on the computer and waits for the answer. */
  const askBrain = async (request: string) => {
    const requestId = newId();
    asked.add(`me:${requestId}`);
    // Read from the start, every old message would pass for the answer.
    if (!resumed) await resume();
    const symon = options.watch();
    await run(requests.ask(prepared, requestId, request));
    const deadline = Date.now() + ANSWER_WAIT_MS;
    const mine = { requestId, answers: [] as string[] };
    waiter = mine;
    let answered: string | null = null;
    while (answered === null && Date.now() < deadline && !isOver()) {
      await symon.next();
      const waiting = await readAnswers();
      if (waiting && !waiting.includes(requestId) && mine.answers.length > 0)
        answered = mine.answers.join("\n\n");
    }
    if (waiter === mine) waiter = null;
    if (answered !== null) return answered;
    late.add(requestId);
    void watchLate();
    return "Symon is still working on it. Tell them you'll say the answer out loud as soon as it lands, and keep talking with them meanwhile.";
  };

  const askBot = async (args: unknown) => {
    const { handle, request } = readBotRequest(args);
    try {
      const answer = await run(requests.bot(prepared, handle, request));
      return answer.finished && answer.reply.trim()
        ? `${answer.name} (@${answer.handle}) answered:\n\n${answer.reply}\n\nSay it as ${answer.name}, starting with "${answer.name} here."`
        : `${answer.name} is still working on it. Say so briefly; the answer will be in ${answer.name}'s chat.`;
    } catch {
      return `There is no bot @${handle} on this call, or it could not be reached.`;
    }
  };

  const runTool = async (name: unknown, args: unknown): Promise<string> => {
    if (isQuickTool(name)) {
      if (name === SYMON_CALL_TOOLS.canvas) await options.showCanvas?.();
      return run(requests.quick(prepared, readQuickRequest(name, args))).then(
        (answer) => answer.text,
        () => "The computer could not be reached for that.",
      );
    }
    if (name === SYMON_CALL_TOOLS.question) {
      if (!options.showsQuestions) return "Nothing was shown here. Ask it out loud and wait.";
      const asks = readQuestion(args);
      if (!asks) return "It needs a question and the words for its button.";
      askedAt = state.turns.length;
      set({ question: { text: asks.question, yes: asks.yes } });
      return `It is on their screen with a "${asks.yes}" button. Ask it out loud in one short sentence, then stop and wait: their spoken yes and the button both count.`;
    }
    if (name !== SYMON_CALL_TOOLS.bot && name !== SYMON_CALL_TOOLS.symon)
      return "That tool is not available.";
    set({ asking: true });
    const answer =
      name === SYMON_CALL_TOOLS.bot
        ? await askBot(args)
        : await askBrain(readSymonRequest(args)).catch(
            () => "Symon's computer could not be reached.",
          );
    if (!isOver()) set({ asking: false });
    return answer;
  };

  const onEvent = (event: Record<string, unknown>) => {
    if (isOver()) return;
    const itemId = typeof event.item_id === "string" ? event.item_id : undefined;
    switch (event.type) {
      case "conversation.item.input_audio_transcription.delta":
        if (typeof event.delta === "string") set({ saying: state.saying + event.delta });
        return;
      case "input_audio_buffer.committed":
        if (itemId) addTurn(itemId);
        return;
      case "conversation.item.input_audio_transcription.completed": {
        const said = typeof event.transcript === "string" ? event.transcript.trim() : "";
        updateTurn(itemId, () => ({ user: said }));
        const answers = said && state.turns.findIndex(({ id }) => id === itemId) >= askedAt;
        set({ saying: "", ...(answers ? { question: null } : {}) });
        return;
      }
      case "response.created": {
        responding = true;
        set({ hiccup: null });
        const last = state.turns.at(-1);
        if (continuing && last) {
          continuing = false;
          updateTurn(undefined, (turn) => ({
            reply: turn.reply && `${turn.reply} `,
            replyDone: false,
          }));
          // A reply to something said takes that turn; anything else starts its own.
        } else if (!last || last.reply !== "" || last.replyDone) addTurn(newId());
        return;
      }
      case "response.output_audio_transcript.delta": {
        const { delta } = event;
        if (typeof delta !== "string") return;
        // One reply can hold several spoken parts, and nothing separates them.
        const gap = itemId !== speakingItem && /\S$/.test(state.turns.at(-1)?.reply ?? "");
        speakingItem = itemId;
        updateTurn(undefined, (turn) => ({ reply: `${turn.reply}${gap ? " " : ""}${delta}` }));
        return;
      }
      case "response.done": {
        responding = false;
        updateTurn(undefined, () => ({ replyDone: true }));
        const next = lateNotes.shift();
        if (next) tellNow(next);
        return;
      }
      case "output_audio_buffer.started":
        set({ speaking: true });
        return;
      case "output_audio_buffer.stopped":
      case "output_audio_buffer.cleared":
        set({ speaking: false });
        return;
      case "response.function_call_arguments.done": {
        const callId = typeof event.call_id === "string" ? event.call_id : "";
        if (!callId) return;
        void runTool(event.name, event.arguments).then((output) => {
          if (isOver()) return;
          continuing = true;
          line?.send({
            type: "conversation.item.create",
            item: { type: "function_call_output", call_id: callId, output },
          });
          line?.send({ type: "response.create" });
        });
        return;
      }
      case "error": {
        const code = (event.error as { code?: unknown } | undefined)?.code;
        if (code === "no-words" || code === "no-answer" || code === "no-voice")
          set({ hiccup: code });
        return;
      }
    }
  };

  /** Hangs up and keeps what was said on Symon's machine. Resolves once it is kept, or could not be. */
  const end = async (failure: SymonCallFailure | null = null): Promise<void> => {
    if (isOver()) return;
    set({
      phase: "ended",
      failure,
      saying: "",
      speaking: false,
      asking: false,
      working: false,
      question: null,
    });
    line?.close();
    line = null;
    const lines = callLines(state.turns);
    if (!startedAt || lines.length === 0) return;
    await run(
      requests.log(prepared, {
        requestId: options.callId,
        startedAt,
        endedAt: now(),
        lines,
      }),
    ).catch(() => undefined);
  };

  const handlers: LineHandlers = {
    onOpen: () => {
      if (isOver() || startedAt) return;
      startedAt = now();
      set({ phase: "live", startedAt });
    },
    onEvent,
    onFail: (reason) => void end(reason),
  };
  const place = async (): Promise<SymonCallLine | null> => {
    if (options.voice === "live") {
      try {
        const [session] = await Promise.all([run(requests.live(prepared)), resume()]);
        if (isOver()) return null;
        set({ billed: session.billing === "api-key" });
        return await options.openLive({ ...handlers, session });
      } catch (error) {
        if (isSymonCallFailed(error)) throw error;
        if (isOver()) return null;
        startedAt = null;
        set({ phase: "connecting", voice: "kokoro", fellBack: true, billed: false });
      }
    } else await resume();
    if (isOver()) return null;
    return options.openLocal({
      ...handlers,
      onPhase: (localPhase) =>
        set({ localPhase, ...(localPhase === "hearing" ? { hiccup: null } : {}) }),
    });
  };
  /** Resolves once he can be heard, or the call ended before that. */
  const start = async () => {
    try {
      const opened = await place();
      if (!opened) return;
      if (isOver()) return opened.close();
      line = opened;
      if (state.muted) opened.setMicEnabled(false);
      if (late.size > 0) void watchLate();
    } catch (error) {
      await end(isSymonCallFailed(error) ? error.reason : "dropped");
    }
  };

  return {
    getState: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** Whether a message in the conversation is his voice's own request to his brain. */
    isOwnRequest: (messageId: string) => asked.has(messageId),
    start,
    levels: async () => (await line?.levels()) ?? null,
    setMuted: (muted: boolean) => {
      line?.setMicEnabled(!muted);
      set({ muted });
    },
    answer,
    /** Stops him mid-sentence. */
    interrupt: () => line?.send({ type: "response.cancel" }),
    /** `failure` is why, when the client had to end it. */
    end: (failure?: SymonCallFailure) => end(failure),
  };
}
