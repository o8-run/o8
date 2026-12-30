import type {
  EnvironmentSymonMessage,
  EnvironmentSymonQuickRequest,
} from "@oper8/contracts/speech";

/** Shared with the computer's session: the tools his voice can call. */
export const SYMON_CALL_TOOLS = {
  symon: "ask_symon",
  bot: "ask_bot",
  plan: "plan_notes",
  threads: "oper8_threads",
  canvas: "oper8_canvas",
  question: "show_question",
} as const;

/** One finished turn of a voice call, as the call screen keeps it. */
export interface CallTurn {
  readonly user: string | null;
  readonly reply: string;
  readonly at?: string;
}

const LINES_MAX = 400;
const LINE_CHARS = 4_000;

/** What was said on a call, in order, for Symon's memory. Empty turns are left out. */
export function callLines(turns: ReadonlyArray<CallTurn>) {
  const lines: { who: "You" | "Symon"; text: string; at?: string }[] = [];
  for (const turn of turns) {
    const at = turn.at === undefined ? {} : { at: turn.at };
    const said = turn.user?.trim();
    if (said) lines.push({ who: "You", text: said.slice(0, LINE_CHARS), ...at });
    const reply = turn.reply.trim();
    if (reply) lines.push({ who: "Symon", text: reply.slice(0, LINE_CHARS), ...at });
  }
  // A very long call keeps its end, where the latest decisions are.
  return lines.slice(-LINES_MAX);
}

/**
 * The conversation with everything said on calls set among his messages by when it was said. A
 * call is saved after the answers that came during it, so the order it is kept in is not this one.
 */
export function placeCalls<
  Message extends { readonly at: string; readonly kind?: string | undefined },
>(messages: ReadonlyArray<Message>, live: ReadonlyArray<Message> = []): ReadonlyArray<Message> {
  const spoken = [...messages.filter((message) => message.kind === "call"), ...live];
  if (spoken.length === 0) return messages;
  const placed: Message[] = [];
  let next = 0;
  for (const message of messages) {
    if (message.kind === "call") continue;
    for (; next < spoken.length && spoken[next]!.at < message.at; next++)
      placed.push(spoken[next]!);
    placed.push(message);
  }
  return [...placed, ...spoken.slice(next)];
}

/** What he wrote since the last read, as a call uses it: answers to what was asked, and news. */
export function sortSymonNews(messages: ReadonlyArray<EnvironmentSymonMessage>) {
  const answers: string[] = [];
  const notes: string[] = [];
  for (const { from, kind, text, errand } of messages) {
    if (from !== "symon" || kind === "update" || kind === "call" || !text.trim()) continue;
    // Never an answer: it would be taken for the reply to whatever was asked last.
    if (errand) notes.push(`The chat "${errand.title}" ended the work it had. It says:\n${text}`);
    else (kind === "note" ? notes : answers).push(text);
  }
  return { answers, notes };
}

function readFields(args: unknown): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(typeof args === "string" ? args : "{}");
    return typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
const textOf = (value: unknown) => (typeof value === "string" ? value : "");

/** The tools this computer answers by itself, without his brain. */
export const isQuickTool = (name: unknown): name is string =>
  name === SYMON_CALL_TOOLS.plan ||
  name === SYMON_CALL_TOOLS.threads ||
  name === SYMON_CALL_TOOLS.canvas;

/** What his voice wants looked up or done; empty when it sent nothing. */
export const readSymonRequest = (args: unknown) => textOf(readFields(args).request);

export function readBotRequest(args: unknown) {
  const fields = readFields(args);
  return { handle: textOf(fields.handle).replace(/^@/, ""), request: textOf(fields.request) };
}

const line = (value: unknown, most: number) =>
  textOf(value).replace(/\s+/g, " ").trim().slice(0, most);

/** One thing he needs their yes for, and what its button says; null without both. */
export function readQuestion(args: unknown) {
  const fields = readFields(args);
  const question = line(fields.question, 140);
  const yes = line(fields.yes, 24);
  return question && yes ? { question, yes } : null;
}

/** The quick tools' arguments, keeping only the fields the server accepts. */
export function readQuickRequest(
  name: string,
  args: unknown,
): typeof EnvironmentSymonQuickRequest.Type {
  if (name === SYMON_CALL_TOOLS.canvas)
    return { action: "canvas", text: typeof args === "string" ? args.slice(0, 8000) : "{}" };
  const fields = readFields(args);
  const field = (key: string, most: number) =>
    typeof fields[key] === "string" ? (fields[key] as string).slice(0, most) : undefined;
  if (name === SYMON_CALL_TOOLS.plan) return { action: "plan", query: field("query", 200) };
  const { action } = fields;
  return {
    // An empty request lists the threads.
    action: action === "read" || action === "send" || action === "start" ? action : "threads",
    threadId: field("threadId", 200),
    project: field("project", 200),
    title: field("title", 200),
    text: field("text", 8000),
    count: typeof fields.count === "number" ? fields.count : undefined,
  };
}
