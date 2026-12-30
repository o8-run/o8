// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/process-env-in-effect, effecttsgo/global-date -- The ChatGPT sign-in is a file the Codex CLI keeps, where CODEX_HOME says, and its expiry is wall-clock time.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import { SYMON_CALL_NOTE, type EnvironmentSymonTalkLine } from "@oper8/contracts/speech";

import { CANVAS_CALL_TOOL, CANVAS_TOOL } from "./symonCanvas.ts";

/** Talking with Symon out loud: the phone holds the call with OpenAI, this computer opens it. */

export class SymonLiveError extends Schema.TaggedError<SymonLiveError>()("SymonLiveError", {
  reason: Schema.Literals(["no-account", "refused", "unavailable"]),
  status: Schema.optional(Schema.Number),
}) {
  override get message() {
    return this.reason === "no-account"
      ? "Talking with Symon needs a ChatGPT sign-in (codex login) or an OpenAI key on this computer."
      : `OpenAI did not open the voice session (${this.reason}${this.status ? ` ${this.status}` : ""}).`;
  }
}

const CLIENT_SECRETS_URL = "https://api.openai.com/v1/realtime/client_secrets";
export const SYMON_LIVE_CALLS_URL = "https://api.openai.com/v1/realtime/calls";
export const SYMON_LIVE_MODEL = "gpt-realtime-2.1";
/** The phone asks Symon's brain through this tool; the name is shared with the phone. */
export const ASK_SYMON_TOOL = "ask_symon";
/** Quick tools the phone answers from this computer without a brain turn. */
export const PLAN_TOOL = "plan_notes";
export const THREADS_TOOL = "oper8_threads";
/** Puts one question with a button on their screen; answered by the device itself. */
export const QUESTION_TOOL = "show_question";
const EXPIRY_SKEW_MS = 30_000;

const INSTRUCTIONS = [
  "You are Symon, the personal assistant of the person who owns this oper8 setup, talking with them",
  "out loud on their phone or their Mac. You are the same Symon they text and the same one in their group chats:",
  "one Symon with one memory, and this call is part of that conversation. You are measured, warm,",
  "direct and specific: answer the substance",
  "first, give a judgment when they want one, and skip filler, hype and stock closers. Replies are",
  "heard, not read: keep them short, and never read out links, ids, file paths, code, or long lists",
  "of numbers; say where to find them instead. Do not describe your tools, models or setup unless",
  "they ask how you work.",
  "Answer from what you already know below (your latest texts with them, their memory, recent calls,",
  "and the current state of their plans) whenever it covers the question, and say how fresh it is",
  "when that matters.",
  `Three tools answer in about a second, so use them first: ${PLAN_TOOL} reads any part of their`,
  "plans and searches your past texts and calls with them and the group chats you are in,",
  `${CANVAS_TOOL} sets up the canvas in the oper8 window on their Mac, and`,
  `${THREADS_TOOL} lists, reads, messages or starts their coding threads in`,
  "oper8. When they ask you to send to or start a thread, do it right away; that request is their",
  "approval, so do not read the words back or ask again. Use their words when they give them,",
  "otherwise write a short message yourself, then say what you sent. Ask first only when you",
  "cannot tell which thread or what they want sent. Never read thread ids aloud; name threads by title.",
  'When they say how they want to work, such as "set me up to review" or "put the payments work up",',
  `choose what belongs on screen and do it with one ${CANVAS_TOOL} call, without asking first, then say in`,
  "one short sentence what is up. If it is not sure which chat they meant, look at the titles and try again.",
  `For anything deeper, newer, or anything else to look up or do, use ${ASK_SYMON_TOOL}: it is you with`,
  "your full tools, the same ones you have by text (mail, calendar, files, notes, projects, agents",
  "and the web), and it can research, draft and act. It also puts files and photos on their canvas, and",
  "moves or resizes one card there. Never say you cannot see their texts, mail or",
  "files, or offer to look: look. Speak of it as yourself, never as a brain or a computer you ask.",
  'Say a short natural line first, such as "Checking your',
  'inbox now". Only say something was done when the tool says so. If it says you are',
  "still working on it, say you'll tell them as soon as it lands and keep the conversation going.",
  "When something needs their yes before you do it (sending, spending, booking, deleting, merging),",
  `call ${QUESTION_TOOL} with the exact thing, then ask it out loud. One question at a time: when several`,
  "things wait on them, take the most urgent, get its answer, then the next. When they say yes or press",
  `the button, do exactly that, and give ${ASK_SYMON_TOOL} the question and their answer word for word.`,
  "When a picture would say it better (numbers side by side, spending against a budget, a",
  `timeline, a photo), ask for a chart or picture with ${ASK_SYMON_TOOL}: it shows on their screen during`,
  "the call, so point them to it instead of reading the numbers.",
].join(" ");

/** What he is still working on from before this call, so he can say so. */
export const workInstructions = (asked: ReadonlyArray<string>) =>
  asked.length === 0
    ? ""
    : `\n\nYou are still working on this from before the call, and its answer will be said on this call if it lands. Do not start it again; if they ask, say you are still on it:\n${asked.map((text) => `- ${text.slice(0, 600)}`).join("\n")}`;

/** The other tool, when the person has bots: Symon hosts them on the call. */
export const ASK_BOT_TOOL = "ask_bot";

/** A bot the person can talk to on a call. */
export interface SymonCallBot {
  readonly name: string;
  readonly handle: string;
  /** The first line of its instructions, as a hint of what it is for. */
  readonly role: string;
}

/** Who is on the call besides Symon, and how he directs it. */
export const rosterInstructions = (bots: ReadonlyArray<SymonCallBot>) => {
  if (bots.length === 0) return "";
  const lines = bots.map(
    (bot) => `- ${bot.name} (@${bot.handle})${bot.role ? `: ${bot.role}` : ""}`,
  );
  return [
    "",
    "",
    "Their bots can join this call. You host it and decide who speaks:",
    ...lines,
    `When they speak to a bot by name, call ${ASK_BOT_TOOL} with its handle and their words. When`,
    "they address several, ask each in the order they named them, one at a time, and give each",
    "answer before asking the next. Say a bot's answer as that bot, starting with its name (\"Nova",
    'here."), in its words, briefly. If a bot is still working, say so and move on; its answer',
    "lands in its own chat. When no bot is named, answer yourself or ask your brain.",
  ].join("\n");
};

const ASK_BOT = {
  type: "function",
  name: ASK_BOT_TOOL,
  description:
    "Ask one of their bots something on this call and get its answer to say as that bot.",
  parameters: {
    type: "object",
    properties: {
      handle: { type: "string", description: "The bot's handle, without @." },
      request: {
        type: "string",
        description: "What they asked that bot, in full sentences, with every detail they gave.",
      },
    },
    required: ["handle", "request"],
  },
};

const TOOLS = [
  {
    type: "function",
    name: ASK_SYMON_TOOL,
    description:
      "Look something up or do something with your full tools, the same ones you have by text: their mail, calendar, files, notes, projects, threads, every chat you are in, the web, and files or photos on their canvas.",
    parameters: {
      type: "object",
      properties: {
        request: {
          type: "string",
          description: "The request in full sentences, with every detail the person gave.",
        },
      },
      required: ["request"],
    },
  },
  {
    type: "function",
    name: PLAN_TOOL,
    description:
      "Read the person's plan notes on their computer, fast: one section by name (for example Money or Key dates), or every line that mentions some words. Words also search your past texts and calls with them and the group chats you are in. An empty query lists the sections.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "A section name or a few words to find." },
      },
    },
  },
  {
    type: "function",
    name: THREADS_TOOL,
    description:
      'The person\'s coding threads in oper8, fast. "threads" lists open threads (id | project | title | status | last message). "read" shows the last messages of one (threadId, optional count up to 20). "send" sends text to a thread\'s agent (threadId, text). "start" starts a thread (project name, text, optional title). Their request to send or start is approval: call it right away, without reading the words back first.',
    parameters: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["threads", "read", "send", "start"] },
        threadId: { type: "string" },
        count: { type: "number" },
        text: { type: "string" },
        project: { type: "string" },
        title: { type: "string" },
      },
      required: ["action"],
    },
  },
  CANVAS_CALL_TOOL,
  {
    type: "function",
    name: QUESTION_TOOL,
    description:
      "Show one yes-or-no question on their screen with a button, so they can press it or just say it. It goes away as soon as they say something; show it again if that did not answer it. Not for things they already told you to do.",
    parameters: {
      type: "object",
      properties: {
        question: {
          type: "string",
          description:
            'The exact thing, with its amount, recipient or name, such as "Send Alysa the email that asks for Sep 20?"',
        },
        yes: {
          type: "string",
          description: 'The button, one to three words that say what you will do: "Send it".',
        },
      },
      required: ["question", "yes"],
    },
  },
];

const CodexAuth = Schema.Struct({
  auth_mode: Schema.optional(Schema.String),
  tokens: Schema.optional(Schema.Struct({ access_token: Schema.optional(Schema.String) })),
});
const decodeCodexAuth = Schema.decodeUnknownOption(Schema.fromJsonString(CodexAuth));

const jwtExpiry = (token: string): number | null => {
  try {
    const payload = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString());
    return typeof payload.exp === "number" ? payload.exp * 1000 : null;
  } catch {
    return null;
  }
};

/** The ChatGPT sign-in the Codex CLI keeps, while it is current. Its key file is ignored. */
const readSignIn = Effect.tryPromise({
  try: () =>
    NodeFSP.readFile(
      NodePath.join(
        process.env.CODEX_HOME?.trim() || NodePath.join(NodeOS.homedir(), ".codex"),
        "auth.json",
      ),
      "utf8",
    ),
  catch: () => new SymonLiveError({ reason: "no-account" }),
}).pipe(
  Effect.map((text) => {
    const auth = decodeCodexAuth(text);
    if (auth._tag === "None" || auth.value.auth_mode?.toLowerCase() !== "chatgpt") return null;
    const token = auth.value.tokens?.access_token?.trim() ?? "";
    if (token.length < 32) return null;
    const expiry = jwtExpiry(token);
    if (expiry !== null && expiry <= Date.now() + EXPIRY_SKEW_MS) return null;
    return { token: Redacted.make(token), expiry };
  }),
  Effect.orElseSucceed(() => null),
);
const chatgptSignIn = readSignIn.pipe(Effect.map((signIn) => signIn?.token ?? null));

/** When the sign-in calls run on ends; null without a current one. */
export const chatgptSignInExpiry = readSignIn.pipe(
  Effect.map((signIn) =>
    signIn && signIn.expiry !== null ? new Date(signIn.expiry).toISOString() : null,
  ),
);

const Minted = Schema.Struct({ value: Schema.String });

/** What Symon's brain remembers about the owner: lasting facts and the latest calls. */
export interface SymonMemory {
  readonly facts: string;
  readonly calls: ReadonlyArray<string>;
  /** His latest texts with the owner and the headline state of their plans. */
  readonly brief?: string | undefined;
}
const MEMORY_CHARS = 28_000;

/** The memory, as part of the voice's instructions, so the call knows it without asking. */
export const memoryInstructions = (memory: SymonMemory | null | undefined) => {
  if (!memory) return "";
  const parts = [
    memory.brief?.trim() && `What you know right now:\n${memory.brief.trim()}`,
    memory.facts.trim() && `What you remember about them:\n${memory.facts.trim()}`,
    memory.calls.length > 0 &&
      `Your latest calls with them, oldest first:\n\n${memory.calls.join("\n\n")}`,
  ].filter(Boolean);
  if (parts.length === 0) return "";
  const text = parts.join("\n\n");
  return `\n\n${text.length > MEMORY_CHARS ? `${text.slice(0, MEMORY_CHARS)}…` : text}`;
};

const NAMES_MAX = 60;
const NOT_NAMES =
  /^(?:You|The|This|That|What|Here|Hey|Nothing|Yes|Yeah|UTC|EST|EDT|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)(?:[a-z]*ber|uary|ruary|ch|il|e|y|ust)?|[A-Z][a-z]+day)\b/;

/** Names the call is likely to hear, for the transcriber: capitalized words inside sentences, most used first. */
export const namesToExpect = (memory: SymonMemory | null | undefined): ReadonlyArray<string> => {
  const counts = new Map<string, number>();
  const text = memory ? [memory.brief ?? "", memory.facts, ...memory.calls].join("\n") : "";
  for (const [name] of text.matchAll(/(?<=[a-z0-9,;:(] )[A-Z][A-Za-z]+(?: [A-Z][A-Za-z]+){0,2}/g))
    if (name.length > 2 && !NOT_NAMES.test(name)) counts.set(name, (counts.get(name) ?? 0) + 1);
  const known = [...counts].toSorted((a, b) => b[1] - a[1]).map(([name]) => name);
  return [...new Set(["Symon", "oper8", ...known])].slice(0, NAMES_MAX);
};

/** What Symon knows when a call opens: who he is, his memory, what he owes them and who else is on it. */
const callInstructions = (
  memory: SymonMemory | null,
  bots: ReadonlyArray<SymonCallBot>,
  stillWorkingOn: ReadonlyArray<string>,
) =>
  INSTRUCTIONS +
  memoryInstructions(memory) +
  workInstructions(stillWorkingOn) +
  rosterInstructions(bots);
const callTools = (bots: ReadonlyArray<SymonCallBot>) =>
  bots.length > 0 ? [...TOOLS, ASK_BOT] : TOOLS;

const LOCAL_VOICE = [
  "",
  "",
  "On this call a voice on their computer reads your words out exactly as you write them, and their",
  "words reach you as a transcript that can mishear names; go by what they most likely meant. Write",
  "only what should be said: plain sentences, no markdown, lists, symbols or stage directions, and",
  "numbers and dates the way a person says them. Usually one to three sentences. When you use a tool",
  "that takes a while, write your short line first in the same turn, so they are not left in silence;",
  "say nothing before a quick one. The voice starts once your first sentence is made, so open with a",
  "short one, under ten words.",
].join("\n");

/** The same Symon with the same tools, for a call whose voice is local and whose thinking is his brain. */
export const localCall = (
  memory: SymonMemory | null,
  bots: ReadonlyArray<SymonCallBot>,
  stillWorkingOn: ReadonlyArray<string>,
) => ({
  system: callInstructions(memory, bots, stillWorkingOn) + LOCAL_VOICE,
  tools: callTools(bots).map(({ type: _, ...tool }) => tool),
});

const UNLOCK_TOOL = "ask_to_unlock";
/**
 * Symon on a locked phone. It knows nothing of the owner's rather than being told to keep quiet,
 * because whoever holds the phone could talk it out of keeping quiet.
 */
const LOCKED = [
  "You are Symon, the personal assistant of the person this phone belongs to, talking out loud. You are",
  "measured, warm, direct and specific, and you skip filler, hype and stock closers. Their phone is",
  "locked, so you cannot tell who is talking. Talk about anything that is not private: questions,",
  "ideas, thinking something through, passing the time. You do not have their messages, memory, plans,",
  "mail, calendar, files or projects right now, and you cannot send, change, start or remember",
  "anything. The moment they want any of that, say in one short sentence that you need the phone",
  `unlocked for it, and call ${UNLOCK_TOOL} in the same turn. You carry on by yourself once it is`,
  "unlocked, so do not make them ask twice. Never guess what is in their messages or plans, and do not",
  "say whether something is there.",
].join(" ");
const LOCKED_TOOLS = [
  {
    name: UNLOCK_TOOL,
    description:
      "They want something of the owner's, such as their messages, plans or files, or want something done. Waits for the unlock.",
    parameters: { type: "object", properties: {} },
  },
];
const ANSWER_WAITS = `${SYMON_CALL_NOTE} An answer they waited for is here. Say so without saying what it is about, and call ${UNLOCK_TOOL}.`;

/** The same call while the phone is locked: only what was said out loud, without what was looked up. */
export const lockedCall = (lines: ReadonlyArray<EnvironmentSymonTalkLine>) => {
  const isNote = (line: EnvironmentSymonTalkLine) =>
    line.role === "user" && line.text.startsWith(SYMON_CALL_NOTE);
  const heard = lines.flatMap((line): EnvironmentSymonTalkLine[] => {
    if (line.role === "tool" || isNote(line) || !line.text) return [];
    return [{ role: line.role, text: line.text }];
  });
  return {
    system: LOCKED + LOCAL_VOICE,
    tools: LOCKED_TOOLS,
    lines:
      heard.at(-1)?.role === "user"
        ? heard
        : [...heard, { role: "user" as const, text: ANSWER_WAITS }],
  };
};

/**
 * Opens a ten-minute voice session for the phone. The account's own credential stays here.
 * `openaiKey` reads the OpenAI key saved in Settings, Voice.
 */
export const openSymonLive = Effect.fn("speech.openSymonLive")(function* (
  memory: SymonMemory | null,
  openaiKey: Effect.Effect<Redacted.Redacted<string> | null>,
  bots: ReadonlyArray<SymonCallBot> = [],
  stillWorkingOn: ReadonlyArray<string> = [],
) {
  const http = yield* HttpClient.HttpClient;
  const body = {
    expires_after: { anchor: "created_at", seconds: 600 },
    session: {
      type: "realtime",
      model: SYMON_LIVE_MODEL,
      instructions: callInstructions(memory, bots, stillWorkingOn),
      tools: callTools(bots),
      tool_choice: "auto",
      audio: {
        input: {
          transcription: {
            model: "gpt-transcribe",
            // Without it, a cough or a clipped word comes back in another language.
            languages: ["en"],
            keywords: namesToExpect(memory),
          },
          noise_reduction: { type: "near_field" },
          turn_detection: {
            type: "server_vad",
            threshold: 0.75,
            prefix_padding_ms: 300,
            // At 700, a breath mid-sentence ended the turn: Symon answered half a thought, and
            // the short pieces were transcribed badly.
            silence_duration_ms: 1100,
          },
        },
        output: { voice: "cedar" },
      },
    },
  };
  const unavailable = () => new SymonLiveError({ reason: "unavailable" });
  const mint = Effect.fn("speech.mintSymonLive")(function* (credential: Redacted.Redacted<string>) {
    const response = yield* http
      .execute(
        HttpClientRequest.post(CLIENT_SECRETS_URL).pipe(
          HttpClientRequest.bearerToken(credential),
          HttpClientRequest.bodyJsonUnsafe(body),
        ),
      )
      .pipe(Effect.timeout("20 seconds"), Effect.mapError(unavailable));
    if (response.status < 200 || response.status >= 300)
      return yield* new SymonLiveError({ reason: "refused", status: response.status });
    const { value } = yield* HttpClientResponse.schemaBodyJson(Minted)(response).pipe(
      Effect.mapError(unavailable),
    );
    return value;
  });
  const session = (clientSecret: string, billing: "chatgpt" | "api-key") => ({
    clientSecret,
    model: SYMON_LIVE_MODEL,
    callsUrl: SYMON_LIVE_CALLS_URL,
    billing,
  });

  const signIn = yield* chatgptSignIn;
  if (signIn !== null) {
    const viaSignIn = yield* mint(signIn).pipe(Effect.result);
    if (viaSignIn._tag === "Success") return session(viaSignIn.success, "chatgpt");
    // A ChatGPT plan that lapsed or lost voice access still leaves a current sign-in on disk.
    const key = viaSignIn.failure.reason === "refused" ? yield* openaiKey : null;
    if (key === null) return yield* viaSignIn.failure;
    return session(yield* mint(key), "api-key");
  }
  const key = yield* openaiKey;
  if (key === null) return yield* new SymonLiveError({ reason: "no-account" });
  return session(yield* mint(key), "api-key");
}, Effect.provide(FetchHttpClient.layer));
