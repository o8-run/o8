import {
  EnvironmentSymonErrand,
  EnvironmentSymonPicture,
  EnvironmentSymonPictureMime,
  type EnvironmentSymonAttachment,
  type EnvironmentSymonCallLogRequest,
  type EnvironmentSymonMessage,
} from "@oper8/contracts/speech";
import { O8SymonErrandOut, type O8SymonState, type O8SymonVoice } from "@oper8/contracts/o8Symon";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import * as ServerConfig from "../config.ts";
import { forkParked } from "../serverActivation.ts";
import { askSymon, hasSymonBrainRoute, symonNext, symonOutbox } from "./symonBrain.ts";
import { chatgptSignInExpiry } from "./symonLive.ts";

/** Work he sent to a chat, with the run that answers it. */
const Errand = Schema.Struct({ ...O8SymonErrandOut.fields, runId: Schema.String });
export type Errand = typeof Errand.Type;

const Saved = Schema.Struct({
  next: Schema.Number,
  /** The newest message the person has seen; a file from before this counts as all seen. */
  readSeq: Schema.optional(Schema.Number),
  voice: Schema.optional(Schema.Literals(["live", "kokoro"])),
  /** Answers saved here that the brain has not been told about yet. */
  unacked: Schema.Array(Schema.String),
  out: Schema.optional(Schema.Array(Errand)),
  messages: Schema.Array(
    Schema.Struct({
      seq: Schema.Number,
      id: Schema.String,
      from: Schema.Literals(["me", "symon"]),
      text: Schema.String,
      at: Schema.String,
      atMs: Schema.Number,
      kind: Schema.optional(Schema.String),
      pictures: Schema.optional(Schema.Number),
      picture: Schema.optional(EnvironmentSymonPictureMime),
      page: Schema.optional(Schema.Boolean),
      answered: Schema.optional(Schema.Boolean),
      errand: Schema.optional(EnvironmentSymonErrand),
    }),
  ),
});
type Kept = (typeof Saved.Type)["messages"][number];
const decodeSaved = Schema.decodeUnknownEffect(Schema.fromJsonString(Saved));

const decodePicture = Schema.decodeUnknownEffect(Schema.fromJsonString(EnvironmentSymonPicture));

const KEPT = 300;
/** The most lines one call adds, so a long one leaves room for what came before it. */
const CALL_KEPT = 80;
/** What the voice handed over during a call, once the call's own words are here to show instead. */
const HANDED_OVER = "handed-over";
/** Without the held read below, open pages poll; its computer is read at most this often between them. */
const READ_EVERY_MS = 2000;
const RETRY_MS = 5000;
const RETRY_MOST_MS = 60_000;
const BANNER_CHARS = 280;
/** A message with no answer after this long stops showing as being worked on. */
const WAITING_MS = 30 * 60 * 1000;

const shown = ({ atMs: _, answered: __, ...message }: Kept): EnvironmentSymonMessage => message;

/**
 * The conversation the person keeps with Symon in this app. It lives on this machine, so the
 * desktop and the phone show the same thread, and Symon's answers are taken from its computer once.
 */
// Each change runs between two yields, so no two requests interleave inside one.
export const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  // A server run without its state directory keeps the conversation in memory only.
  const config = yield* Effect.serviceOption(ServerConfig.ServerConfig);
  const file = Option.map(config, ({ stateDir }) => path.join(stateDir, "symon-conversation.json"));
  const pictureDir = Option.map(config, ({ stateDir }) => path.join(stateDir, "symon-pictures"));
  // Without a state directory, pictures live as long as this server does.
  const heldPictures = new Map<string, EnvironmentSymonPicture>();
  const pictureFile = (dir: string, id: string) =>
    path.join(dir, `${id.replace(/[^A-Za-z0-9-]/g, "_")}.json`);
  const keepPicture = (id: string, picture: EnvironmentSymonPicture) =>
    Option.match(pictureDir, {
      onNone: () => Effect.sync(() => void heldPictures.set(id, picture)),
      onSome: (dir) =>
        fs
          .makeDirectory(dir, { recursive: true })
          .pipe(Effect.andThen(fs.writeFileString(pictureFile(dir, id), JSON.stringify(picture)))),
    }).pipe(Effect.ignore({ log: true }));
  let next = 1;
  let unacked: ReadonlyArray<string> = [];
  let messages: Array<Kept> = [];
  let readSeq = 0;
  let voice: O8SymonVoice = "live";
  let out: ReadonlyArray<Errand> = [];
  // Read on the first request for Symon, so a server that never talks to him opens no file.
  const load = yield* Effect.cached(
    Effect.fromOption(file).pipe(
      Effect.flatMap((saved) => fs.readFileString(saved)),
      Effect.flatMap(decodeSaved),
      Effect.map((saved) => {
        next = saved.next;
        unacked = saved.unacked;
        messages = [...saved.messages];
        readSeq = saved.readSeq ?? saved.next - 1;
        voice = saved.voice ?? "live";
        out = saved.out ?? [];
      }),
      Effect.ignore,
    ),
  );
  let reachable = true;
  let reading = false;
  let readAt = 0;
  // Set once this server keeps a held read open, so a page's request never starts one of its own.
  let watched = false;

  const wrote = (message: Kept) =>
    message.from === "symon" && message.kind !== "call" && message.kind !== "update";
  const isUnread = (message: Kept) => wrote(message) && message.seq > readSeq;
  const describe = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    const unread = messages.filter(isUnread);
    const newest = unread.at(-1);
    const said = messages.findLast(wrote);
    return {
      unread: unread.length,
      newest: newest
        ? {
            seq: newest.seq,
            kind: newest.kind ?? "final",
            text: newest.text.slice(0, BANNER_CHARS),
            ...(newest.errand ? { errand: newest.errand } : {}),
          }
        : null,
      ...(said ? { said: said.text.slice(0, BANNER_CHARS) } : {}),
      latestSeq: next - 1,
      readSeq,
      waiting: messages.filter(
        (message) => message.from === "me" && !message.answered && now - message.atMs < WAITING_MS,
      ).length,
      out: out.map(({ runId: _, ...errand }) => errand),
      reachable,
      voice,
      liveSignInExpiresAt: yield* chatgptSignInExpiry,
    } satisfies O8SymonState;
  });
  const state = yield* SubscriptionRef.make<O8SymonState | null>(null);
  /** Tells every open screen where things stand, when that changed. */
  const publish = Effect.gen(function* () {
    const current = yield* describe;
    if (!Equal.equals(yield* SubscriptionRef.get(state), current))
      yield* SubscriptionRef.set(state, current);
  });

  // A write that fails costs the copy on disk, not the conversation in memory.
  const save = Effect.suspend(() =>
    Option.match(file, {
      onNone: () => Effect.void,
      onSome: (saved) =>
        fs.writeFileString(saved, JSON.stringify({ next, readSeq, voice, unacked, out, messages })),
    }),
  ).pipe(Effect.ignore({ log: true }), Effect.andThen(publish));

  const read = Effect.fnUntraced(function* (from: typeof symonOutbox | typeof symonNext) {
    const answers = yield* from(unacked);
    const known = new Set(messages.map((message) => message.id));
    const fresh = answers.filter((answer) => !known.has(answer.id));
    const answeredNow = new Set(
      fresh.filter((answer) => answer.kind === "final").flatMap((answer) => answer.replyTo),
    );
    const changed = fresh.length > 0 || unacked.length > 0;
    unacked = answers.map((answer) => answer.id);
    if (!changed) return;
    for (const answer of fresh) if (answer.picture) yield* keepPicture(answer.id, answer.picture);
    const now = yield* Clock.currentTimeMillis;
    messages = [
      ...messages.map((message) =>
        message.from === "me" && answeredNow.has(`oper8:${message.id.slice(3)}`)
          ? { ...message, answered: true }
          : message,
      ),
      ...fresh.map((answer) => ({
        seq: next++,
        id: answer.id,
        from: "symon" as const,
        text: answer.text,
        at: answer.createdAt,
        atMs: now,
        kind: answer.kind,
        ...(answer.picture?.mime === "text/html"
          ? { page: true }
          : answer.picture
            ? { picture: answer.picture.mime }
            : {}),
      })),
    ].slice(-KEPT);
    yield* save;
  });

  /** The messages after `after`, having first collected what Symon has sent since. */
  const sync = Effect.fn("symonConversation.sync")(function* (after: number) {
    yield* load;
    const now = yield* Clock.currentTimeMillis;
    if (!watched && !reading && now - readAt >= READ_EVERY_MS) {
      reading = true;
      // The box answers over ssh and can take seconds, or the full timeout when it is off. The
      // saved conversation is returned at once; what the read brings shows on the next request.
      yield* read(symonOutbox).pipe(
        Effect.as(true),
        Effect.catchCause(() => Effect.succeed(false)),
        Effect.flatMap((ok) =>
          Effect.sync(() => {
            reachable = ok;
          }),
        ),
        Effect.ensuring(
          Effect.sync(() => {
            reading = false;
            readAt = now;
          }),
        ),
        Effect.andThen(publish),
        Effect.forkDetach,
      );
    }
    return {
      messages: messages
        .filter((message) => message.seq > after && message.kind !== HANDED_OVER)
        .map(shown),
      waiting: messages
        .filter(
          (message) =>
            message.from === "me" && !message.answered && now - message.atMs < WAITING_MS,
        )
        .map((message) => message.id.slice(3)),
      reachable,
    };
  });

  /** Adds the person's message and hands it over; one that did not arrive is taken out again. */
  const keepMine = Effect.fnUntraced(function* <A, E, R>(
    requestId: string,
    text: string,
    more: Pick<Kept, "pictures" | "errand" | "answered">,
    handOver: Effect.Effect<A, E, R>,
  ) {
    yield* load;
    const id = `me:${requestId}`;
    if (messages.some((message) => message.id === id)) return;
    const now = yield* DateTime.now;
    messages = [
      ...messages,
      {
        seq: next++,
        id,
        from: "me" as const,
        text,
        at: DateTime.formatIso(now),
        atMs: DateTime.toEpochMillis(now),
        ...more,
      },
    ].slice(-KEPT);
    yield* save;
    yield* handOver.pipe(
      Effect.tapError(() =>
        Effect.suspend(() => {
          messages = messages.filter((message) => message.id !== id);
          return save;
        }),
      ),
    );
  });

  /** Adds the person's message to the conversation and hands it to Symon. */
  const ask = Effect.fn("symonConversation.ask")(function* (
    requestId: string,
    text: string,
    attachments: ReadonlyArray<EnvironmentSymonAttachment>,
    about?: string,
  ) {
    yield* keepMine(
      requestId,
      text,
      attachments.length > 0 ? { pictures: attachments.length } : {},
      askSymon(requestId, text, attachments, about),
    );
  });

  /** The person's words for a chat he sent work to, which skip him. */
  const askChat = <A, E, R>(
    requestId: string,
    text: string,
    errand: EnvironmentSymonErrand,
    send: Effect.Effect<A, E, R>,
  ) => keepMine(requestId, text, { errand, answered: true }, send);

  /** Work left for a chat: it shows as out until `cameBack`. */
  const sentOut = Effect.fn("symonConversation.sentOut")(function* (errand: Errand) {
    yield* load;
    out = [...out.filter(({ threadId }) => threadId !== errand.threadId), errand];
    yield* save;
  });

  /** Ends an errand; `text` is what came back, null when the person ended it themselves. */
  const cameBack = Effect.fn("symonConversation.cameBack")(function* (
    { threadId, runId, title, project }: Errand,
    text: string | null,
  ) {
    yield* load;
    // A newer message to that chat took its place, and that one still has to answer.
    if (!out.some((errand) => errand.runId === runId)) return;
    out = out.filter((errand) => errand.runId !== runId);
    if (text !== null) {
      const now = yield* DateTime.now;
      messages = [
        ...messages,
        {
          seq: next++,
          id: `errand:${runId}`,
          from: "symon" as const,
          text,
          at: DateTime.formatIso(now),
          atMs: DateTime.toEpochMillis(now),
          kind: "errand",
          errand: { threadId, title, project },
        },
      ].slice(-KEPT);
    }
    yield* save;
  });

  const stillOut = Effect.map(load, () => out);

  /** Adds what was said on a finished call, so the conversation reads the same spoken or typed. */
  const addCall = Effect.fn("symonConversation.addCall")(function* (
    call: EnvironmentSymonCallLogRequest,
  ) {
    yield* load;
    const id = `call:${call.requestId}`;
    if (messages.some((message) => message.id.startsWith(id))) return;
    const now = yield* Clock.currentTimeMillis;
    const during = (at: string) => at >= call.startedAt && at <= call.endedAt;
    messages = [
      ...messages.map((message) =>
        message.from === "me" && message.kind === undefined && during(message.at)
          ? { ...message, kind: HANDED_OVER }
          : message,
      ),
      ...call.lines.slice(-CALL_KEPT).map((line, index) => ({
        seq: next++,
        id: `${id}:${index}`,
        from: line.who === "You" ? ("me" as const) : ("symon" as const),
        text: line.text,
        at: line.at ?? call.endedAt,
        atMs: now,
        kind: "call",
        answered: true,
      })),
    ].slice(-KEPT);
    yield* save;
  });

  /** What he was asked and has not answered yet, for a call that starts while he works. */
  const unanswered = Effect.gen(function* () {
    yield* load;
    const now = yield* Clock.currentTimeMillis;
    return messages
      .filter(
        (message) => message.from === "me" && !message.answered && now - message.atMs < WAITING_MS,
      )
      .map((message) => message.text);
  });

  /** A picture Symon sent in this conversation; null when it is not kept here. */
  const picture = Effect.fn("symonConversation.picture")(function* (id: string) {
    yield* load;
    if (!messages.some((message) => message.id === id && (message.picture || message.page)))
      return null;
    return yield* Option.match(pictureDir, {
      onNone: () => Effect.succeed(heldPictures.get(id) ?? null),
      onSome: (dir) =>
        fs.readFileString(pictureFile(dir, id)).pipe(
          Effect.flatMap(decodePicture),
          Effect.orElseSucceed(() => null),
        ),
    });
  });

  const markRead = Effect.fn("symonConversation.markRead")(function* (seq: number) {
    yield* load;
    const seen = Math.min(seq, next - 1);
    if (seen <= readSeq) return;
    readSeq = seen;
    yield* save;
  });

  const setVoice = Effect.fn("symonConversation.setVoice")(function* (chosen: O8SymonVoice) {
    yield* load;
    voice = chosen;
    yield* save;
  });

  const subscribe = Stream.unwrap(
    load.pipe(
      Effect.andThen(publish),
      Effect.as(
        SubscriptionRef.changes(state).pipe(
          Stream.flatMap((current) => (current ? Stream.make(current) : Stream.empty)),
        ),
      ),
    ),
  );

  /** Keeps one request waiting at the brain, so what he sends is here the moment he sends it. */
  const watch = Effect.gen(function* () {
    yield* load;
    watched = true;
    let failures = 0;
    while (true) {
      const ok = yield* read(symonNext).pipe(
        Effect.as(true),
        Effect.catchCause(() => Effect.succeed(false)),
      );
      reachable = ok;
      yield* publish;
      failures = ok ? 0 : failures + 1;
      if (!ok) yield* Effect.sleep(Math.min(RETRY_MS * 2 ** (failures - 1), RETRY_MOST_MS));
    }
  });

  return {
    sync,
    ask,
    askChat,
    sentOut,
    cameBack,
    stillOut,
    addCall,
    unanswered,
    picture,
    markRead,
    setVoice,
    subscribe,
    watch,
  };
});

/** One conversation for the whole server: its HTTP calls, its live state and the held read share it. */
export class SymonConversation extends Context.Service<
  SymonConversation,
  Effect.Success<typeof make>
>()("oper8/speech/symonConversation") {}

export const layer = Layer.effect(
  SymonConversation,
  Effect.gen(function* () {
    const conversation = yield* make;
    const config = yield* ServerConfig.ServerConfig;
    // A test server would take the answers meant for the owner's own app.
    if (config.devUrl === undefined && hasSymonBrainRoute()) yield* forkParked(conversation.watch);
    return conversation;
  }),
);
