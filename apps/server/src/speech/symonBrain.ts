// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-json-in-effect -- The brain runs locally via bin/symon or over ssh, and the request is a plain object.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodePath from "node:path";

import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  EnvironmentSymonBriefing,
  EnvironmentSymonPicture,
  EnvironmentSymonTalkResult,
  type EnvironmentSymonTalkLine,
} from "@oper8/contracts/speech";

export class SymonBrainError extends Schema.TaggedError<SymonBrainError>()("SymonBrainError", {
  cause: Schema.Defect(),
}) {
  override get message() {
    return "Symon could not be reached.";
  }
}

/** Outbox ids the brain lets this app acknowledge. */
const ANSWER_ID = /^[a-f0-9-]+:oper8-(final|update(-[2-9])?|media(-[2-9])?|note(-[2-9])?)$/;
const sshTarget = () => process.env.O8_SYMON_SSH_TARGET?.trim() || "symon";
const localBrainBin = () => process.env.O8_SYMON_BIN?.trim() ?? "";
const useLocalBrain = () =>
  !process.env.O8_SYMON_SSH_TARGET?.trim() && NodeFS.existsSync(localBrainBin());

/**
 * Whether a local brain binary or ssh route is available. Only an environment that reaches the
 * brain offers Symon; elsewhere every message would fail.
 */
export const hasSymonBrainRoute = (): boolean => {
  if (useLocalBrain()) return true;
  if (process.env.O8_SYMON_SSH_TARGET?.trim()) return true;
  const target = process.env.O8_SYMON_SSH_TARGET?.trim();
  if (!target) return false;
  try {
    const resolved = NodeChildProcess.execFileSync("/usr/bin/ssh", ["-G", target], {
      encoding: "utf8",
      timeout: 5_000,
      stdio: ["ignore", "pipe", "ignore"],
    });
    const field = (name: string) => resolved.match(new RegExp(`^${name} (.+)$`, "m"))?.[1]?.trim();
    return field("hostname") !== target || (field("proxyjump") ?? "none") !== "none";
  } catch {
    return false;
  }
};

const BRAIN_TIMEOUT_MS = 45_000;
/** The socket a brain on this computer listens on; null when it is elsewhere or not running. */
const localSocket = () => {
  if (!useLocalBrain()) return null;
  const socket = NodePath.join(NodePath.dirname(localBrainBin()), "..", "run", "brain.sock");
  return NodeFS.existsSync(socket) ? socket : null;
};

const BrainReply = Schema.fromJsonString(
  Schema.Struct({
    ok: Schema.Boolean,
    result: Schema.optional(Schema.Unknown),
    error: Schema.optional(Schema.String),
  }),
);
const decodeReply = Schema.decodeUnknownSync(BrainReply);

/** One request straight to the brain's socket: its command-line client costs a Node start each time. */
const askSocket = (
  path: string,
  command: string,
  ids: ReadonlyArray<string>,
  input: string | undefined,
  signal: AbortSignal,
) =>
  new Promise<unknown>((resolve, reject) => {
    const chunks: Array<Buffer> = [];
    const socket = NodeNet.createConnection({ path, signal });
    socket.setTimeout(BRAIN_TIMEOUT_MS, () => socket.destroy(new Error("The brain timed out.")));
    socket.on("connect", () =>
      socket.write(
        `${JSON.stringify({ command, ids, ...(input ? { input: JSON.parse(input) } : {}) })}\n`,
      ),
    );
    socket.on("data", (chunk: Buffer) => chunks.push(chunk));
    socket.on("error", reject);
    socket.on("end", () => {
      try {
        const reply = decodeReply(Buffer.concat(chunks).toString("utf8"));
        if (reply.ok) resolve(reply.result);
        else reject(new Error(reply.error));
      } catch (cause) {
        reject(cause);
      }
    });
  });

/** Runs one brain command here or over ssh on its computer and returns its answer, parsed. */
export const brain = (command: string, ids: ReadonlyArray<string>, input?: string) =>
  Effect.tryPromise({
    try: (signal) =>
      new Promise<unknown>((resolve, reject) => {
        const socket = localSocket();
        if (socket) return resolve(askSocket(socket, command, ids, input, signal));
        const local = useLocalBrain();
        const file = local ? localBrainBin() : "/usr/bin/ssh";
        const args = local
          ? [command, ...ids]
          : [
              "-o",
              "BatchMode=yes",
              "-o",
              "ConnectTimeout=10",
              sshTarget(),
              `~/symon/bin/symon ${[command, ...ids].join(" ")}`,
            ];
        const child = NodeChildProcess.execFile(
          file,
          args,
          { signal, timeout: BRAIN_TIMEOUT_MS, maxBuffer: 8 * 1024 * 1024 },
          (error, stdout) => {
            if (error) return reject(error);
            try {
              resolve(JSON.parse(stdout));
            } catch (cause) {
              reject(cause);
            }
          },
        );
        child.stdin?.end(input ?? "");
      }),
    catch: (cause) => new SymonBrainError({ cause }),
  });

/** Sends one message to Symon. It joins the thread Symon keeps with its owner. */
export const askSymon = Effect.fn("speech.askSymon")(function* (
  requestId: string,
  text: string,
  attachments: ReadonlyArray<{ readonly mime: string; readonly base64: string }> = [],
  /** The briefing item this answers; the brain takes it off his briefing. */
  about?: string,
) {
  yield* brain("oper8-ask", [], JSON.stringify({ requestId, text, attachments, about }));
});

const Answers = Schema.Array(
  Schema.Struct({
    id: Schema.String,
    kind: Schema.String,
    text: Schema.String,
    replyTo: Schema.Array(Schema.String),
    createdAt: Schema.String,
    /** A picture Symon sent, carried inline from his machine. */
    picture: Schema.optional(EnvironmentSymonPicture),
  }),
);

const decodeAnswers = Schema.decodeUnknownEffect(Answers);

/** Tells the brain which answers this app has saved, then returns the ones still waiting. */
export const symonOutbox = Effect.fn("speech.symonOutbox")(function* (
  saved: ReadonlyArray<string>,
) {
  const ids = saved.filter((id) => ANSWER_ID.test(id));
  if (ids.length > 0) yield* brain("oper8-ack", ids);
  const waiting = yield* brain("oper8-outbox", []);
  return yield* decodeAnswers(waiting).pipe(
    Effect.mapError((cause) => new SymonBrainError({ cause })),
  );
});

/** The same, but the brain holds the request until something is waiting, for up to 20 seconds. */
export const symonNext = Effect.fn("speech.symonNext")(function* (saved: ReadonlyArray<string>) {
  const waiting = yield* brain(
    "oper8-next",
    saved.filter((id) => ANSWER_ID.test(id)),
  );
  return yield* decodeAnswers(waiting).pipe(
    Effect.mapError((cause) => new SymonBrainError({ cause })),
  );
});

const decodeTalk = Schema.decodeUnknownEffect(EnvironmentSymonTalkResult);

/** One turn of a call whose voice is local, answered by the model behind his texts. */
export const symonTalk = Effect.fn("speech.symonTalk")(function* (
  system: string,
  tools: ReadonlyArray<unknown>,
  lines: ReadonlyArray<EnvironmentSymonTalkLine>,
) {
  return yield* decodeTalk(
    yield* brain("voice-turn", [], JSON.stringify({ system, tools, lines })),
  ).pipe(Effect.mapError((cause) => new SymonBrainError({ cause })));
});

const decodeBriefing = Schema.decodeUnknownEffect(Schema.NullOr(EnvironmentSymonBriefing));

/** What Symon has ready to show when he is opened. */
export const symonBriefing = Effect.fn("speech.symonBriefing")(function* () {
  return yield* decodeBriefing(yield* brain("briefing", [])).pipe(
    Effect.mapError((cause) => new SymonBrainError({ cause })),
  );
});

const Threads = Schema.Array(
  Schema.Struct({
    key: Schema.String,
    kind: Schema.String,
    label: Schema.String,
    mine: Schema.Boolean,
    turns: Schema.Number,
    busy: Schema.Boolean,
    sent: Schema.Array(
      Schema.Struct({
        id: Schema.String,
        kind: Schema.String,
        text: Schema.String,
        createdAt: Schema.String,
      }),
    ),
  }),
);
const decodeThreads = Schema.decodeUnknownEffect(Threads);

/** Symon's conversations and what he last sent in each. */
export const symonThreads = Effect.fn("speech.symonThreads")(function* () {
  const listed = yield* brain("oper8-threads", []);
  const threads = yield* decodeThreads(listed).pipe(
    Effect.mapError((cause) => new SymonBrainError({ cause })),
  );
  return { threads };
});
