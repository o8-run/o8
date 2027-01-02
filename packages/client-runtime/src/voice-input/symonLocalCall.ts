import { SYMON_CALL_NOTE, type EnvironmentSymonTalkLine } from "@oper8/contracts/speech";

import { isGoodbye } from "./symonGoodbye.ts";
import { createSpeechGate } from "./symonSpeechGate.ts";
import { createTalkOverGate, isTalkingOver } from "./symonTalkOver.ts";

/** Who speaks for him on a local call, and how fast. */
export const SYMON_KOKORO = {
  model: "kokoro-82m",
  voice: "af_heart",
  speed: 1.25,
  language: "auto",
} as const;

/** What the call is doing, for the screen to say so while nobody is talking. */
export type SymonLocalCallPhase =
  | "listening"
  | "hearing"
  /** Still hearing after a while, so they are talking at length or something behind them is. */
  | "hearing-long"
  /** They finished, and what they said is being turned into words. */
  | "words"
  | "thinking"
  | "speaking";

/** The client's microphone, one sentence at a time. */
export interface SymonCallEars {
  readonly start: (handlers: {
    /** The words of one sentence; empty when there were none. */
    readonly onHeard: (text: string) => void;
    readonly onFail: (message: string) => void;
  }) => void;
  /** The person finished talking: turn what was recorded into words. */
  readonly finish: () => void;
  readonly cancel: () => void;
  /** Whether the microphone really records yet, for a client whose microphone takes time to open. */
  readonly isOpen?: () => boolean;
  /** Loudness now, 0 to 1. */
  readonly level: () => number;
  /**
   * How loud it was before this call began, from a microphone that was open already and whose
   * first recording holds it; null while that is not known yet.
   */
  readonly earlier?: () => ReadonlyArray<{ readonly ms: number; readonly level: number }> | null;
  /** Loudness while he talks, from a client that hears and speaks at once. */
  readonly levelOver?: () => number;
}

/** The client's local voice. Resolves once the words were said, or right after `signal` aborts. */
export interface SymonCallMouth {
  readonly speak: (text: string, signal: AbortSignal, onStart: () => void) => Promise<void>;
  readonly level: () => number;
  /** How many characters of the text were said aloud so far. */
  readonly said?: () => number;
  readonly pause?: () => void;
  readonly resume?: () => void;
}

/** How a call that nobody looks at ends: by saying goodbye, or by saying nothing. */
export interface SymonHandsFree {
  /** What he answers to a goodbye. */
  readonly goodbye: string;
  /** What he says before he hangs up because it stayed quiet. */
  readonly quiet: string;
  readonly quietMostMs: number;
  /** They still wait for an answer he promised, so quiet means nothing yet. */
  readonly isAnswerDue: () => boolean;
  readonly answerDueMostMs: number;
  readonly onHangUp: () => void;
}

type TalkResult = {
  readonly text: string;
  readonly calls: ReadonlyArray<{
    readonly id: string;
    readonly name: string;
    readonly arguments: string;
  }>;
};

const TICK_MS = 80;
/** A recording nobody spoke into is started over, so its file stays small. */
const IDLE_MOST_MS = 45_000;
/** Words that take longer than this are not coming, and the call would wait for them forever. */
const WORDS_MOST_MS = 20_000;
const HEARING_LONG_MS = 10_000;
const FAILURES_MOST = 3;
/** Ears that never closed still hear the end of him, through the room or a headset's delay. */
const TAIL_MS = 320;
const LINES_MOST = 300;
const LINES_KEPT = 200;
const NEARLY_DONE_CHARS = 25;
/** The gate of a key: whatever is heard while it is down is them talking. */
const KEY_HELD: ReturnType<typeof createSpeechGate> = {
  reset: () => {},
  begin: () => {},
  feed: () => "speaking",
};
const CUT_OFF = "(Not said by them; they cut you off there and did not hear the rest.)";

/**
 * A call with Symon whose voice is local and free. It takes and gives the same events as the
 * realtime call, so one screen shows both; the thinking is `talk`, Symon's own brain. The
 * microphone and the voice take turns, unless the client can hear while he talks: then somebody
 * talking over him holds his sentence, and either ends it or, after a false alarm, lets it go on.
 */
export function createSymonLocalCall(options: {
  readonly ears: SymonCallEars;
  readonly mouth: SymonCallMouth;
  readonly talk: (lines: ReadonlyArray<EnvironmentSymonTalkLine>) => Promise<TalkResult>;
  readonly newId: () => string;
  readonly onEvent: (event: Record<string, unknown>) => void;
  readonly onPhase: (phase: SymonLocalCallPhase) => void;
  readonly onFail: (message: string, reason: "no-words" | "no-answer") => void;
  readonly handsFree?: SymonHandsFree | undefined;
  /**
   * They hold a key while they talk: `setMicEnabled(false)` is letting it go. The key says when a
   * sentence starts and ends, so no pause ends it and no quiet voice is missed.
   */
  readonly pushToTalk?: boolean | undefined;
}) {
  const { ears, mouth, onEvent, handsFree, pushToTalk = false } = options;
  const gate = pushToTalk ? KEY_HELD : createSpeechGate();
  const overGate = createTalkOverGate();
  let lines: Array<EnvironmentSymonTalkLine> = [];
  // Tool answers go right after the calls that asked for them; words said meanwhile follow.
  let answers: Array<EnvironmentSymonTalkLine> = [];
  let said: Array<EnvironmentSymonTalkLine> = [];
  const pending = new Map<string, string>();
  let closed = false;
  let muted = false;
  let listening = false;
  let hearing = false;
  let hearingMs = 0;
  /** They were told that it is their turn. */
  let invited = false;
  let transcribing = false;
  let busy = false;
  let owesReply = false;
  let failures = 0;
  let idleMs = 0;
  let wordsMs = 0;
  let quietMs = 0;
  let farewell = false;
  let caughtUp = !ears.earlier;
  let speech: AbortController | null = null;
  let saying = "";
  let voicing = false;
  let tailMs = 0;
  /** His sentence waits while whoever talked over him is heard out. */
  let held = false;
  let over = "";
  let cutOff = false;
  let retry: ReturnType<typeof setTimeout> | undefined;
  /** They let go of the key, and what they said was not read yet. */
  let owesWords = false;

  const stopListening = () => {
    if (listening) ears.cancel();
    listening = hearing = false;
  };
  const heardWords = (words: string) => {
    const item_id = options.newId();
    onEvent({ type: "input_audio_buffer.committed", item_id });
    onEvent({
      type: "conversation.item.input_audio_transcription.completed",
      item_id,
      transcript: words,
    });
    said.push({ role: "user", text: cutOff ? `${CUT_OFF} ${words}` : words });
    cutOff = false;
    owesReply = true;
    quietMs = 0;
    farewell = handsFree !== undefined && isGoodbye(words);
  };
  const goOn = () => {
    held = false;
    overGate.falseAlarm();
    options.onPhase("speaking");
    onEvent({ type: "output_audio_buffer.started" });
    mouth.resume?.();
  };
  const hold = () => {
    held = true;
    mouth.pause?.();
    onEvent({ type: "output_audio_buffer.stopped" });
    listen();
    gate.begin();
    hearing = true;
    hearingMs = 0;
    options.onPhase("hearing");
  };
  const listen = () => {
    listening = true;
    hearing = false;
    idleMs = 0;
    gate.reset();
    invited = held;
    ears.start({
      onHeard: (text) => {
        if (closed) return;
        listening = hearing = transcribing = false;
        failures = 0;
        const words = text.trim();
        if (held) {
          const left = saying.length - (mouth.said?.() ?? 0);
          if (!isTalkingOver(words, saying, left <= NEARLY_DONE_CHARS)) return goOn();
          held = false;
          over = words;
          speech?.abort();
          return;
        }
        if (words) heardWords(words);
        settle();
      },
      onFail: notHeard,
    });
  };
  const invite = () => {
    invited = true;
    options.onPhase(pending.size > 0 ? "thinking" : "listening");
  };
  const readWords = () => {
    transcribing = true;
    wordsMs = 0;
    options.onPhase("words");
    ears.finish();
  };
  const notHeard = (message: string) => {
    if (closed) return;
    const lost = transcribing;
    listening = hearing = transcribing = false;
    if (held) return goOn();
    failures += 1;
    if (failures >= FAILURES_MOST) return options.onFail(message, "no-words");
    if (lost) onEvent({ type: "error", error: { code: "no-words" } });
    // oxlint-disable-next-line effecttsgo/global-timers -- Clients run a call outside an Effect runtime.
    retry = setTimeout(settle, 1000);
  };

  /** Decides what comes next whenever something finished: answer, or go back to listening. */
  const settle = () => {
    if (closed || busy || transcribing) return;
    if (handsFree && farewell) return void hangUp(handsFree, handsFree.goodbye);
    if (pushToTalk && (!muted || owesWords)) {
      // Whatever he owes them waits, and answers this too.
      if (!listening) listen();
      if (!muted) return;
      owesWords = false;
      return readWords();
    }
    if (owesReply && pending.size === 0) {
      // Mid-sentence, the reply waits for the rest of it.
      if (!hearing) void respond();
      return;
    }
    if (listening) return;
    if (muted) invite();
    else listen();
  };

  const respond = async () => {
    busy = true;
    owesReply = false;
    stopListening();
    lines.push(...answers, ...said);
    answers = [];
    said = [];
    if (lines.length > LINES_MOST) {
      const from = lines.findIndex(
        (line, index) => index >= lines.length - LINES_KEPT && line.role === "user",
      );
      if (from > 0) lines = lines.slice(from);
    }
    options.onPhase("thinking");
    const answer = await options.talk(lines).catch(() => null);
    if (closed) return;
    if (!answer) {
      failures += 1;
      busy = false;
      if (failures >= FAILURES_MOST) return options.onFail("Symon could not answer.", "no-answer");
      onEvent({ type: "error", error: { code: "no-answer" } });
      return settle();
    }
    failures = 0;
    if (answer.text || answer.calls.length > 0) {
      lines.push({
        role: "assistant",
        text: answer.text,
        ...(answer.calls.length > 0 ? { calls: answer.calls } : {}),
      });
      onEvent({ type: "response.created" });
      if (answer.text)
        onEvent({ type: "response.output_audio_transcript.delta", delta: answer.text });
      for (const call of answer.calls) pending.set(call.id, call.name);
      // Tools start while he says his line, so the wait is shorter.
      for (const call of answer.calls)
        onEvent({
          type: "response.function_call_arguments.done",
          call_id: call.id,
          name: call.name,
          arguments: call.arguments,
        });
      // They hold the key again before he answered, so his words are only written.
      const isTheirTurn = pushToTalk && (!muted || owesWords);
      const heardOf = answer.text && !isTheirTurn ? await say(answer.text) : null;
      if (closed) return;
      if (heardOf !== null) keepOnlySaid(heardOf);
      onEvent({ type: "response.done" });
    }
    goOnListening();
  };
  const goOnListening = () => {
    busy = false;
    if (over) heardWords(over);
    over = "";
    settle();
  };

  /** Says one last thing, unless they talk over it because they were not done. */
  const hangUp = async (call: SymonHandsFree, lastWords: string) => {
    busy = true;
    farewell = false;
    stopListening();
    await say(lastWords);
    if (closed) return;
    if (over) goOnListening();
    else call.onHangUp();
  };

  /** What was said before this call began is in its first recording; this finds out how it ended. */
  const catchUp = (earlier: NonNullable<ReturnType<NonNullable<SymonCallEars["earlier"]>>>) => {
    let talking = false;
    let spoke = false;
    let ms = 0;
    for (const piece of earlier) {
      for (ms += piece.ms; ms >= TICK_MS; ms -= TICK_MS) {
        const heard = gate.feed(piece.level, TICK_MS);
        talking = heard === "speaking";
        if (heard !== "ended") continue;
        spoke = true;
        gate.reset();
      }
    }
    if (talking) {
      hearing = invited = true;
      hearingMs = 0;
      options.onPhase("hearing");
    } else if (spoke) readWords();
  };

  /** He remembers only what they heard of a sentence that was cut off. */
  const keepOnlySaid = (chars: number) => {
    const line = lines.at(-1);
    if (line?.role !== "assistant" || chars >= line.text.length) return;
    const text = line.text.slice(0, chars).trimEnd();
    lines.pop();
    if (text || line.calls) lines.push({ ...line, text: text && `${text}...` });
    cutOff = true;
  };

  /** Says it, and returns how much was heard when it was cut off, if the voice can tell. */
  const say = async (text: string): Promise<number | null> => {
    const speaking = new AbortController();
    speech = speaking;
    saying = text;
    overGate.reset();
    let heardOf: number | null = null;
    speaking.signal.addEventListener("abort", () => (heardOf = mouth.said?.() ?? null));
    await mouth
      .speak(text, speaking.signal, () => {
        if (closed || speaking.signal.aborted) return;
        voicing = true;
        options.onPhase("speaking");
        onEvent({ type: "output_audio_buffer.started" });
      })
      .catch(() => {
        if (!closed && !speaking.signal.aborted)
          onEvent({ type: "error", error: { code: "no-voice" } });
      });
    speech = null;
    // Whoever started talking as he finished is simply heard next.
    held = voicing = false;
    quietMs = 0;
    tailMs = ears.levelOver && !speaking.signal.aborted ? TAIL_MS : 0;
    if (!closed) onEvent({ type: "output_audio_buffer.stopped" });
    return heardOf;
  };

  // oxlint-disable-next-line effecttsgo/global-timers -- Clients run a call outside an Effect runtime.
  const timer = setInterval(() => {
    if (voicing && !held) {
      if (
        !muted &&
        !speech?.signal.aborted &&
        ears.levelOver &&
        overGate.feed(ears.levelOver(), mouth.level())
      )
        hold();
      return;
    }
    if (tailMs > 0) {
      tailMs -= TICK_MS;
      return;
    }
    if (transcribing) {
      wordsMs += TICK_MS;
      if (wordsMs < WORDS_MOST_MS) return;
      ears.cancel();
      notHeard("Symon could not make out the words.");
      return;
    }
    if (!listening) return;
    if (!caughtUp) {
      const earlier = ears.earlier?.() ?? null;
      if (!earlier) return;
      caughtUp = true;
      catchUp(earlier);
      if (transcribing || hearing) return;
    }
    quietMs += TICK_MS;
    if (!invited && (ears.isOpen?.() ?? true)) invite();
    const heard = gate.feed(ears.level(), TICK_MS);
    if (heard === "waiting") {
      if (handsFree) {
        const isDue = pending.size > 0 || handsFree.isAnswerDue();
        if (quietMs >= (isDue ? handsFree.answerDueMostMs : handsFree.quietMostMs))
          return void hangUp(handsFree, handsFree.quiet);
      }
      idleMs += TICK_MS;
      if (idleMs < IDLE_MOST_MS) return;
      stopListening();
      settle();
      return;
    }
    if (!hearing) {
      hearing = true;
      hearingMs = 0;
      options.onPhase("hearing");
    }
    const wasLong = hearingMs >= HEARING_LONG_MS;
    hearingMs += TICK_MS;
    if (heard === "ended") readWords();
    else if (!pushToTalk && !wasLong && hearingMs >= HEARING_LONG_MS)
      options.onPhase("hearing-long");
  }, TICK_MS);

  settle();

  return {
    send: (event: Record<string, unknown>) => {
      if (closed) return;
      const item = event.item as
        | { type?: string; call_id?: string; output?: string; content?: { text?: string }[] }
        | undefined;
      if (event.type === "conversation.item.create" && item?.type === "function_call_output") {
        const id = item.call_id ?? "";
        const name = pending.get(id);
        if (name === undefined) return;
        pending.delete(id);
        answers.push({ role: "tool", id, name, text: item.output ?? "" });
      } else if (event.type === "conversation.item.create" && item?.type === "message") {
        const text = (item.content ?? []).map((part) => part.text ?? "").join("\n");
        const note = `${SYMON_CALL_NOTE} ${text}`;
        if (text) said.push({ role: "user", text: note });
      } else if (event.type === "response.create") {
        owesReply = true;
        settle();
      } else if (event.type === "response.cancel") {
        if (held) {
          held = false;
          ears.cancel();
          listening = hearing = transcribing = false;
        }
        speech?.abort();
      }
    },
    levels: async () => ({
      mic: listening && !transcribing ? ears.level() : 0,
      symon: speech && !held ? mouth.level() : 0,
    }),
    setMicEnabled: (enabled: boolean) => {
      const wasMuted = muted;
      muted = !enabled;
      if (pushToTalk) {
        if (muted && !wasMuted) owesWords = true;
        return settle();
      }
      // In a loud room, muting is how they say they are done, so what was said still counts.
      if (muted && hearing && !transcribing) return readWords();
      if (muted && !transcribing) stopListening();
      settle();
    },
    close: () => {
      if (closed) return;
      closed = true;
      clearInterval(timer);
      clearTimeout(retry);
      speech?.abort();
      if (listening || transcribing) ears.cancel();
    },
  };
}
