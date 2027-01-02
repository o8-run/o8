/**
 * Mail that needs the owner. It only reads and leaves drafts: nothing here sends, archives or marks.
 * After Savannah Feder's idea (https://x.com/SavannahFeder/status/2127248015446638967), through
 * Peter Steinberger's gog (https://github.com/steipete/gogcli), which keeps the owner's sign-in.
 */
import type { ModelSelection } from "@oper8/contracts/modelSelection";
import { O8MailError, O8MailItem, type O8MailState, O8MailVerdict } from "@oper8/contracts/o8Mail";
import * as HostProcess from "@oper8/shared/HostProcess";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { decodeJsonResult } from "@oper8/shared/schemaJson";

import * as ServerConfig from "../config.ts";
import { makeJsonStore } from "../o8/jsonStore.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import {
  AccountList,
  draftPrompt,
  judgePrompt,
  LOOK_BACK_DAYS,
  type Mail,
  type MailOnList,
  MailThread,
  parseJudgement,
  readThread,
  replySubject,
  ThreadList,
} from "./mailRules.ts";

export const MAIL_FILE = "o8-mail.json";
const CHECK_EVERY = "10 minutes";
/** The launch has better things to do. */
const FIRST_CHECK_AFTER = "20 seconds";
/** A model that cannot answer is not asked again every few minutes. */
const REST_AFTER_FAILURE_MS = 60 * 60_000;
const MOST_THREADS = 300;
/** A first look at a full mailbox is spread over several checks. */
const MOST_READ_AT_ONCE = 40;
const JUDGED_AT_ONCE = 20;
const MOST_ANSWERS = 40;
/** The tool gives a sign-in five minutes. */
const SIGN_IN_TIMEOUT = "6 minutes";
const EMAIL = /^[^\s@,-][^\s@,]*@[^\s@,]+\.[^\s@,]+$/u;
const LARGEST_ANSWER_BYTES = 8 * 1024 * 1024;
const SEARCH = `in:inbox -category:promotions -category:social -category:forums newer_than:${LOOK_BACK_DAYS}d`;

const Waiting = Schema.Struct({
  ...O8MailItem.fields,
  thread: Schema.String,
  messageId: Schema.String,
  replyTo: Schema.String,
  sender: Schema.String,
});
type Waiting = typeof Waiting.Type;

const Saved = Schema.Struct({
  /** The mailboxes the owner turned on. */
  accounts: Schema.Array(Schema.String),
  /** Threads that were looked at, by mailbox and thread: how they stood and their last message. */
  seen: Schema.Record(
    Schema.String,
    Schema.Struct({ version: Schema.String, messageId: Schema.String }),
  ),
  items: Schema.Array(Waiting),
  answers: Schema.Array(
    Schema.Struct({ verdict: O8MailVerdict, from: Schema.String, subject: Schema.String }),
  ),
});
type Saved = typeof Saved.Type;

const hasGmail = ({ services }: { readonly services?: ReadonlyArray<string> | null | undefined }) =>
  services == null || services.includes("gmail");
const decodeAccounts = decodeJsonResult(AccountList);
const decodeThreads = decodeJsonResult(ThreadList);
const decodeThread = decodeJsonResult(MailThread);

export class MailService extends Context.Service<
  MailService,
  {
    readonly subscribe: Stream.Stream<O8MailState>;
    readonly setAccount: (input: {
      readonly email: string;
      readonly on: boolean;
    }) => Effect.Effect<void, O8MailError>;
    /** Signs in to one more mailbox and turns it on. The owner finishes it in their browser. */
    readonly addAccount: (input: { readonly email: string }) => Effect.Effect<void, O8MailError>;
    readonly answer: (input: {
      readonly itemId: string;
      readonly verdict: O8MailVerdict;
    }) => Effect.Effect<void, O8MailError>;
    readonly draft: (input: {
      readonly itemId: string;
    }) => Effect.Effect<{ readonly text: string }, O8MailError>;
    readonly saveDraft: (input: {
      readonly itemId: string;
      readonly text: string;
    }) => Effect.Effect<void, O8MailError>;
    /** Looks at every mailbox that is on. */
    readonly check: Effect.Effect<void>;
  }
>()("oper8/o8Mail/MailService") {}

export const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const config = yield* ServerConfig.ServerConfig;
  const runner = yield* ProcessRunner.ProcessRunner;
  const environment = yield* HostProcess.Environment;
  const settings = yield* ServerSettings.ServerSettingsService;
  const textGeneration = yield* TextGeneration.TextGeneration;
  const serviceScope = yield* Effect.scope;
  const store = yield* makeJsonStore({
    stateDir: config.stateDir,
    fileName: MAIL_FILE,
    schema: Saved,
    empty: { accounts: [], seen: {}, items: [], answers: [] } satisfies Saved,
  });
  const live = yield* SubscriptionRef.make<{
    readonly signedIn: ReadonlyArray<string>;
    readonly failing: ReadonlySet<string>;
  }>({ signedIn: [], failing: new Set() });
  const checks = Semaphore.makeUnsafe(1);
  let restUntil = 0;

  const gog = Effect.fn("O8Mail.gog")(function* <A>(
    args: ReadonlyArray<string>,
    decode: (json: string) => Result.Result<A, unknown>,
    { stdin, timeout = "30 seconds" }: { stdin?: string; timeout?: Duration.Input } = {},
  ) {
    const output = yield* runner
      .run({
        command: environment.O8_GOG_BIN?.trim() || "gog",
        args: [...args, "--json", "--no-input"],
        stdin,
        timeout,
        maxOutputBytes: LARGEST_ANSWER_BYTES,
      })
      .pipe(
        Effect.tapError((cause) => Effect.logDebug("oper8 mail tool did not answer", { cause })),
        Effect.mapError(() => new O8MailError({ message: "The mail tool did not answer." })),
      );
    const decoded = output.code === 0 ? decode(output.stdout) : null;
    if (decoded === null || Result.isFailure(decoded)) {
      return yield* new O8MailError({ message: "The mailbox could not be read." });
    }
    return decoded.success;
  });

  const signIns = gog(["auth", "list"], decodeAccounts).pipe(
    Effect.map(({ accounts }) =>
      (accounts ?? []).filter(hasGmail).map(({ email }) => email.toLowerCase()),
    ),
    Effect.orElseSucceed((): ReadonlyArray<string> => []),
    Effect.tap((signedIn) => SubscriptionRef.update(live, (now) => ({ ...now, signedIn }))),
  );

  const threadOf = (account: string, id: string) =>
    gog(["gmail", "thread", "get", id, "--account", account], decodeThread).pipe(
      Effect.map(readThread),
    );

  // A model call that reads only its prompt: the empty folder keeps it out of every checkout.
  const ask = Effect.fn("O8Mail.ask")(function* (prompt: string) {
    const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "o8-mail-" });
    const modelSelection: ModelSelection = (yield* settings.getSettings)
      .textGenerationModelSelection;
    const reply = yield* textGeneration.generateTranscriptionPostProcessing({
      cwd,
      prompt,
      modelSelection,
    });
    return reply.transcription;
  }, Effect.scoped);

  const judge = Effect.fn("O8Mail.judge")(function* (
    mails: ReadonlyArray<Mail>,
    listed: ReadonlyArray<MailOnList>,
  ) {
    const now = yield* DateTime.now;
    const { answers } = yield* store.get;
    const resting = DateTime.toEpochMillis(now) < restUntil;
    const judgement = resting
      ? null
      : yield* ask(
          judgePrompt({ today: DateTime.formatIsoDate(now), mails, answers, listed }),
        ).pipe(
          Effect.map((reply) => parseJudgement(reply, mails.length)),
          Effect.tapError((cause) => Effect.logWarning("oper8 mail not sorted", { cause })),
          Effect.orElseSucceed(() => null),
        );
    if (judgement === null) {
      if (!resting) restUntil = DateTime.toEpochMillis(now) + REST_AFTER_FAILURE_MS;
      return yield* new O8MailError({ message: "The model could not sort the mail." });
    }
    return judgement;
  });

  const checkAccount = Effect.fn("O8Mail.checkAccount")(function* (account: string) {
    const before = yield* store.get;
    if (!before.accounts.includes(account)) return;
    const { threads } = yield* gog(
      ["gmail", "search", SEARCH, "--account", account, "--max", String(MOST_THREADS)],
      decodeThreads,
    );
    const listed = new Map(
      (threads ?? []).map(({ id, date, messageCount }) => [
        `${account}/${id}`,
        { id, version: `${messageCount} ${date}` },
      ]),
    );
    const changed = [...listed]
      .filter(([key, { version }]) => before.seen[key]?.version !== version)
      .slice(0, MOST_READ_AT_ONCE);
    // Mail between the owner's own mailboxes has no mark in the one that receives it.
    const others = new Set((yield* SubscriptionRef.get(live)).signedIn);
    others.delete(account);
    // One that cannot be read stays unseen, so the next check tries it again.
    const read = (yield* Effect.forEach(
      changed,
      ([key, { id, version }]) =>
        threadOf(account, id).pipe(
          Effect.map((mails) => [{ key, id, version, last: mails.at(-1) }]),
          Effect.orElseSucceed(() => []),
        ),
      { concurrency: 4 },
    )).flat();
    if (changed.length > 0 && read.length === 0) {
      return yield* new O8MailError({ message: "The mailbox could not be read." });
    }
    const waits = read.flatMap(({ key, id, last }) =>
      last === undefined || last.bulk || last.sent || others.has(last.from.address)
        ? []
        : [{ key, id, last }],
    );
    const fresh = waits.filter(({ key, last }) => before.seen[key]?.messageId !== last.messageId);
    const found: Array<Waiting> = [];
    const over = new Set<string>();
    for (let start = 0; start < fresh.length; start += JUDGED_AT_ONCE) {
      const batch = fresh.slice(start, start + JUDGED_AT_ONCE);
      const senders = new Set(batch.map(({ last }) => last.from.address));
      // Only the same sender can settle one, so no stranger's message takes another off the list.
      const listed = [...before.items, ...found].filter(
        (item) => item.account === account && senders.has(item.sender) && !over.has(item.id),
      );
      const { picked, over: settled } = yield* judge(
        batch.map(({ last }) => last),
        listed,
      );
      for (const [index, { id }] of listed.entries()) if (settled.has(index)) over.add(id);
      for (const [index, wants] of picked) {
        const { key, id, last } = batch[index]!;
        found.push({
          id: key,
          thread: id,
          messageId: last.messageId,
          replyTo: last.replyTo,
          sender: last.from.address,
          account,
          from: last.from.name,
          subject: last.subject,
          ask: wants,
          text: last.text,
          at: last.at,
          url: `https://mail.google.com/mail/u/?authuser=${encodeURIComponent(account)}#all/${id}`,
        });
      }
    }
    const waitingFor = new Map(waits.map(({ key, last }) => [key, last.messageId]));
    const reread = new Set(read.map(({ key }) => key));
    yield* store.modify((now) =>
      Effect.succeed(
        now.accounts.includes(account)
          ? {
              ...now,
              seen: Object.fromEntries([
                ...Object.entries(now.seen).filter(
                  ([key]) => !key.startsWith(`${account}/`) || listed.has(key),
                ),
                ...read.map(({ key, version, last }) => [
                  key,
                  { version, messageId: last?.messageId ?? "" },
                ]),
              ]),
              items: [
                // Answered, archived or deleted in the mailbox itself takes one off the list.
                ...now.items.filter(
                  (item) =>
                    item.account !== account ||
                    (!over.has(item.id) &&
                      listed.has(item.id) &&
                      (!reread.has(item.id) || waitingFor.get(item.id) === item.messageId)),
                ),
                ...found.filter(({ id }) => !over.has(id)),
              ].toSorted((left, right) => right.at.localeCompare(left.at)),
            }
          : now,
      ),
    );
  });

  const look = (account: string) =>
    checkAccount(account).pipe(
      checks.withPermits(1),
      Effect.as(false),
      Effect.catchCause((cause) =>
        Effect.logWarning("oper8 mail check failed", { cause }).pipe(Effect.as(true)),
      ),
      Effect.flatMap((fails) =>
        SubscriptionRef.update(live, (now) => {
          const failing = new Set(now.failing);
          if (fails) failing.add(account);
          else failing.delete(account);
          return { ...now, failing };
        }),
      ),
    );

  const check = Effect.gen(function* () {
    yield* signIns;
    yield* Effect.forEach((yield* store.get).accounts, look, { discard: true });
  }).pipe(Effect.withSpan("O8Mail.check"));
  yield* check.pipe(
    Effect.repeat(Schedule.spaced(CHECK_EVERY)),
    Effect.delay(FIRST_CHECK_AFTER),
    Effect.forkIn(serviceScope),
  );

  const itemOf = Effect.fn("O8Mail.itemOf")(function* (itemId: string) {
    const item = (yield* store.get).items.find(({ id }) => id === itemId);
    return item ?? (yield* new O8MailError({ message: "This message is no longer waiting." }));
  });
  const save = (change: (state: Saved) => Saved) =>
    store
      .modify((state) => Effect.succeed(change(state)))
      .pipe(
        Effect.tapError((cause) => Effect.logWarning("oper8 mail not saved", { cause })),
        Effect.mapError(() => new O8MailError({ message: "Could not save this." })),
      );

  const setAccount = Effect.fn("O8Mail.setAccount")(function* (input: {
    readonly email: string;
    readonly on: boolean;
  }) {
    const account = input.email.toLowerCase();
    if (input.on && !(yield* SubscriptionRef.get(live)).signedIn.includes(account)) {
      return yield* new O8MailError({ message: "This mailbox is not signed in." });
    }
    yield* save((state) => ({
      accounts: [
        ...state.accounts.filter((other) => other !== account),
        ...(input.on ? [account] : []),
      ],
      seen: Object.fromEntries(
        Object.entries(state.seen).filter(([key]) => !key.startsWith(`${account}/`)),
      ),
      items: state.items.filter((item) => item.account !== account),
      answers: state.answers,
    }));
    if (input.on) yield* look(account).pipe(Effect.forkIn(serviceScope));
  });

  return MailService.of({
    check,
    subscribe: Stream.zipLatestWith(
      store.changes,
      SubscriptionRef.changes(live),
      ({ accounts, items }, { signedIn, failing }): O8MailState => ({
        ready: signedIn.length > 0,
        accounts: signedIn.map((email) => ({
          email,
          on: accounts.includes(email),
          failing: failing.has(email),
        })),
        items: items.map(
          ({ thread: _, messageId: __, replyTo: ___, sender: ____, ...item }) => item,
        ),
      }),
    ).pipe(Stream.changes),
    setAccount,
    addAccount: Effect.fn("O8Mail.addAccount")(function* ({ email }) {
      const account = email.toLowerCase();
      if (!EMAIL.test(account)) {
        return yield* new O8MailError({
          message: "Type the whole address, such as name@gmail.com.",
        });
      }
      const { accounts } = yield* gog(["auth", "list"], decodeAccounts);
      const known = accounts?.find((other) => other.email.toLowerCase() === account);
      const { failing } = yield* SubscriptionRef.get(live);
      if (known === undefined || !hasGmail(known) || failing.has(account)) {
        // A new sign-in replaces the old one, so it keeps what that could do.
        const services = [...new Set([...(known?.services ?? []), "gmail"])].join(",");
        yield* gog(["auth", "add", account, `--services=${services}`], Result.succeed, {
          timeout: SIGN_IN_TIMEOUT,
        }).pipe(
          Effect.tapError((cause) =>
            Effect.logWarning("oper8 mail sign-in not finished", { cause }),
          ),
          Effect.mapError(
            () => new O8MailError({ message: "The sign-in to Google was not finished." }),
          ),
        );
      }
      yield* signIns;
      yield* setAccount({ email: account, on: true });
    }),
    answer: Effect.fn("O8Mail.answer")(function* ({ itemId, verdict }) {
      const { from, subject } = yield* itemOf(itemId);
      yield* save((state) => ({
        ...state,
        items: state.items.filter(({ id }) => id !== itemId),
        answers: [...state.answers, { verdict, from, subject }].slice(-MOST_ANSWERS),
      }));
    }),
    draft: Effect.fn("O8Mail.draft")(function* ({ itemId }) {
      const { account, thread } = yield* itemOf(itemId);
      const mails = yield* threadOf(account, thread);
      const owner = new Set((yield* SubscriptionRef.get(live)).signedIn);
      const text = yield* ask(draftPrompt({ mails, owner })).pipe(
        Effect.tapError((cause) => Effect.logWarning("oper8 mail reply not written", { cause })),
        Effect.mapError(() => new O8MailError({ message: "The reply could not be written." })),
      );
      return { text: text.trim() };
    }),
    saveDraft: Effect.fn("O8Mail.saveDraft")(function* ({ itemId, text }) {
      const item = yield* itemOf(itemId);
      yield* gog(
        [
          "gmail",
          "drafts",
          "create",
          "--account",
          item.account,
          `--to=${item.replyTo}`,
          `--subject=${replySubject(item.subject)}`,
          `--reply-to-message-id=${item.messageId}`,
          "--body-file=-",
        ],
        Result.succeed,
        { stdin: text },
      );
    }),
  });
});

export const layer = Layer.effect(MailService, make).pipe(Layer.provide(ProcessRunner.layer));
