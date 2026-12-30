import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import {
  AuthSettingsWriteScope,
  AuthTerminalOperateScope,
  EnvironmentAuthorizationError,
} from "./auth.ts";
import { IsoDateTime, TrimmedNonEmptyString } from "./baseSchemas.ts";

/** A message that goes no further until the owner answers it. */
export const O8MailItem = Schema.Struct({
  id: TrimmedNonEmptyString,
  /** The mailbox it came to. */
  account: TrimmedNonEmptyString,
  from: TrimmedNonEmptyString,
  subject: Schema.String,
  /** What it wants, in one sentence. */
  ask: TrimmedNonEmptyString,
  /** The start of the message, without what it quotes. */
  text: Schema.String,
  at: IsoDateTime,
  url: TrimmedNonEmptyString,
});
export type O8MailItem = typeof O8MailItem.Type;

export const O8MailState = Schema.Struct({
  /** Whether the mail tool is installed and signed in to at least one mailbox. */
  ready: Schema.Boolean,
  accounts: Schema.Array(
    Schema.Struct({
      email: TrimmedNonEmptyString,
      on: Schema.Boolean,
      /** The last look at this mailbox failed. */
      failing: Schema.Boolean,
    }),
  ),
  /** The newest first. */
  items: Schema.Array(O8MailItem),
});
export type O8MailState = typeof O8MailState.Type;

export const O8MailVerdict = Schema.Literals(["done", "not-important"]);
export type O8MailVerdict = typeof O8MailVerdict.Type;

export class O8MailError extends Schema.TaggedError<O8MailError>()("O8MailError", {
  message: TrimmedNonEmptyString,
}) {}

export const O8_MAIL_WS_METHODS = {
  subscribe: "o8Mail.subscribe",
  setAccount: "o8Mail.setAccount",
  addAccount: "o8Mail.addAccount",
  answer: "o8Mail.answer",
  draft: "o8Mail.draft",
  saveDraft: "o8Mail.saveDraft",
} as const;

const MailRpcError = Schema.Union([O8MailError, EnvironmentAuthorizationError]);

export const O8MailRpcs = [
  Rpc.make(O8_MAIL_WS_METHODS.subscribe, {
    payload: Schema.Struct({}),
    success: O8MailState,
    error: MailRpcError,
    stream: true,
  }),
  Rpc.make(O8_MAIL_WS_METHODS.setAccount, {
    payload: Schema.Struct({ email: TrimmedNonEmptyString, on: Schema.Boolean }),
    error: MailRpcError,
  }),
  /** Opens the sign-in in the browser of the computer that runs this, and answers once it is over. */
  Rpc.make(O8_MAIL_WS_METHODS.addAccount, {
    payload: Schema.Struct({ email: TrimmedNonEmptyString }),
    error: MailRpcError,
  }),
  /** Takes a message off the list; the answer teaches which ones belong on it. */
  Rpc.make(O8_MAIL_WS_METHODS.answer, {
    payload: Schema.Struct({ itemId: TrimmedNonEmptyString, verdict: O8MailVerdict }),
    error: MailRpcError,
  }),
  /** Writes a reply for the owner to read and change. Nothing leaves this computer. */
  Rpc.make(O8_MAIL_WS_METHODS.draft, {
    payload: Schema.Struct({ itemId: TrimmedNonEmptyString }),
    success: Schema.Struct({ text: Schema.String }),
    error: MailRpcError,
  }),
  /** Puts a reply in the mailbox's drafts. Only the owner sends it. */
  Rpc.make(O8_MAIL_WS_METHODS.saveDraft, {
    payload: Schema.Struct({ itemId: TrimmedNonEmptyString, text: TrimmedNonEmptyString }),
    error: MailRpcError,
  }),
] as const;

// Who may run commands here could read the mailbox themselves; nobody else sees it.
export const O8_MAIL_CLIENT_GUARDED_RPC_SCOPES = {
  [O8_MAIL_WS_METHODS.setAccount]: AuthSettingsWriteScope,
  [O8_MAIL_WS_METHODS.addAccount]: AuthSettingsWriteScope,
  [O8_MAIL_WS_METHODS.answer]: AuthTerminalOperateScope,
  [O8_MAIL_WS_METHODS.draft]: AuthTerminalOperateScope,
  [O8_MAIL_WS_METHODS.saveDraft]: AuthTerminalOperateScope,
} as const;

export const O8_MAIL_RPC_SCOPES = {
  ...O8_MAIL_CLIENT_GUARDED_RPC_SCOPES,
  [O8_MAIL_WS_METHODS.subscribe]: AuthTerminalOperateScope,
} as const;
