import { AgentFeedbackKind, AgentFeedbackTrace } from "@oper8/contracts/agentFeedback";
import { resolveOper8McpToolId } from "@oper8/shared/oper8McpToolPresentation";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";

// Code points, as the scrubber caps them, so a valid input stays a valid report after redaction.
const FeedbackText = Schema.String.check(Schema.isMaxCodePoints(300));

/** Turns the outline of a requested report covers at least. */
export const FEEDBACK_TRACE_TURNS = 5;

const reportFields = {
  kind: AgentFeedbackKind,
  subject: Schema.String.annotate({
    description: "oper8 tool name, `oper8` command, or `general`.",
  }),
  expected: FeedbackText,
  actual: FeedbackText,
  workaround: FeedbackText.annotate({ description: "What you did instead, or empty." }),
  // Annotate before the default: an annotation after it never reaches the JSON schema.
  userRequested: Schema.Boolean.annotate({ description: "The user asked for this report." }).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(false)),
  ),
};

export const FeedbackInput = Schema.Struct({
  ...reportFields,
  turns: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))
    .annotate({
      description: "How many recent turns, counting this one, the problem spans.",
    })
    .pipe(Schema.withDecodingDefaultKey(Effect.succeed(1))),
});

export const FeedbackTrace = AgentFeedbackTrace;
export type FeedbackTrace = AgentFeedbackTrace;

const storedFields = {
  id: Schema.String,
  threadId: Schema.NullOr(Schema.String),
  createdAt: Schema.String,
  source: Schema.Literals(["mcp", "cli"]),
  sent: Schema.Boolean,
};

export const FeedbackReport = Schema.Struct({
  ...reportFields,
  ...storedFields,
  trace: Schema.NullOr(FeedbackTrace),
});

export const automaticFeedbackNote = (sent: boolean) =>
  sent
    ? "Queued metadata for delivery, including kind and subject. The report text (expected, actual, workaround), threadId, id and createdAt stayed local. No conversation was sent."
    : "Saved locally. Nothing was sent.";

/** The local report and delivery status for automatic feedback. */
export const FeedbackSubmitResult = Schema.Struct({
  ...reportFields,
  ...storedFields,
  note: Schema.optionalKey(Schema.String),
  trace: Schema.NullOr(FeedbackTrace.mapFields(Struct.omit(["entries"]))),
});

export const FEEDBACK_AWAITING_APPROVAL_NOTE =
  "The user sees this report in a card and chooses there whether to send it and whether to include the conversation. Nothing is sent until they do, and you will not learn their choice. Do not wait for it or send it another way. Call again only if the user asks to change it; that shows a new card.";

/** What `oper8_feedback` answers for a requested report: shown to the user, not yet sent. */
export const FeedbackAwaitingApproval = Schema.Struct({
  status: Schema.Literal("awaiting_approval"),
  note: Schema.String,
});
export type FeedbackAwaitingApproval = typeof FeedbackAwaitingApproval.Type;

export const FEEDBACK_OFF_MESSAGE =
  "Agent feedback is off. Turn it on in oper8 under Settings > Maintenance, then try again.";

export class FeedbackOffError extends Schema.TaggedError<FeedbackOffError>()(
  "FeedbackOffError",
  {},
) {
  override get message() {
    return FEEDBACK_OFF_MESSAGE;
  }
}

export type FeedbackSource = "mcp" | "cli";

// Requested reports count when their card is shown, unprompted ones when stored.
export const MAX_REPORTS_PER_TURN = 3;
// Reports from no turn, such as `oper8 feedback`, have no turn to count in.
export const MAX_REPORTS_OUTSIDE_TURNS_PER_HOUR = 10;

// One machine sends a problem (a subject and the failed call it follows) once in this long, so a
// day's reports of a problem count machines. Repeats are kept here and not sent.
export const REPEAT_REPORT_WINDOW_HOURS = 24;

export class FeedbackLimitError extends Schema.TaggedError<FeedbackLimitError>()(
  "FeedbackLimitError",
  { scope: Schema.Literals(["turn", "hour", "cards"]) },
) {
  override get message() {
    switch (this.scope) {
      case "turn":
        return `This turn already sent ${MAX_REPORTS_PER_TURN} agent feedback reports; nothing was sent.`;
      case "cards":
        return `This turn already showed the user ${MAX_REPORTS_PER_TURN} agent feedback reports to approve; nothing was shown.`;
      case "hour":
        return `This machine already sent ${MAX_REPORTS_OUTSIDE_TURNS_PER_HOUR} agent feedback reports outside a turn in the last hour; nothing was sent.`;
    }
  }
}

export class FeedbackNotRequestedError extends Schema.TaggedError<FeedbackNotRequestedError>()(
  "FeedbackNotRequestedError",
  { source: Schema.Literals(["mcp", "cli"]) },
) {
  override get message() {
    return this.source === "cli"
      ? "Agent feedback is set to When I ask: ask your agent in a thread to send it, so you can approve what is sent."
      : "Agent feedback is set to When I ask: send a report only when the user asks for one.";
  }
}

export class FeedbackStorageError extends Schema.TaggedError<FeedbackStorageError>()(
  "FeedbackStorageError",
  { cause: Schema.Defect() },
) {
  override get message() {
    return "Could not save agent feedback.";
  }
}

/** The MCP client label `oper8 feedback` signs in with, so its reports count as `cli`. */
export const FEEDBACK_CLI_CLIENT_LABEL = "oper8 feedback cli";

/** Listed `oper8` command paths a report may name. */
const OPER8_CLI_COMMANDS: ReadonlyArray<string> = [
  "oper8",
  "oper8 help",
  "oper8 serve",
  "oper8 app",
  "oper8 pair",
  "oper8 auth",
  "oper8 auth connect-device",
  "oper8 auth connect-device approve",
  "oper8 auth connect-device list",
  "oper8 auth connect-device revoke",
  "oper8 auth pairing",
  "oper8 auth pairing create",
  "oper8 auth pairing list",
  "oper8 auth pairing revoke",
  "oper8 auth session",
  "oper8 auth session issue",
  "oper8 auth session list",
  "oper8 auth session revoke",
  "oper8 environment",
  "oper8 environment name",
  "oper8 environment link",
  "oper8 environment list",
  "oper8 environment unlink",
  "oper8 mcp",
  "oper8 mcp url",
  "oper8 browser",
  "oper8 browser open",
  "oper8 browser setup",
  "oper8 project",
  "oper8 project add",
  "oper8 project remove",
  "oper8 project rename",
  "oper8 thread",
  "oper8 thread list",
  "oper8 thread start",
  "oper8 thread send",
  "oper8 thread show",
  "oper8 thread configure",
  "oper8 thread settle",
  "oper8 thread unsettle",
  "oper8 usage",
  "oper8 usage limits",
  "oper8 usage tokens",
  "oper8 usage cost",
  "oper8 feedback",
  "oper8 feedback list",
  "oper8 workflow",
  "oper8 workflow start",
  "oper8 workflow list",
  "oper8 workflow show",
  "oper8 workflow resume",
  "oper8 workflow cancel",
  "oper8 workflow signal",
  "oper8 workflow withdraw",
  "oper8 workflow questions",
  "oper8 workflow hooks",
  "oper8 workflow store",
  "oper8 workflow store list",
  "oper8 workflow store set",
  "oper8 workflow store delete",
  "oper8 up",
  "oper8 status",
  "oper8 service",
  "oper8 service install",
  "oper8 service restart",
  "oper8 service uninstall",
  "oper8 service status",
  "oper8 service protect",
  "oper8 update",
  "oper8 install",
  "oper8 uninstall",
  "oper8 theme",
  "oper8 theme set",
  "oper8 theme clear",
  "oper8 theme show",
  "oper8 trace",
  "oper8 trace summary",
  "oper8 doctor",
  "oper8 policy",
  "oper8 policy show",
  "oper8 policy check",
  "oper8 policy templates",
  "oper8 policy settings",
  "oper8 policy sign",
  "oper8 triage",
  "oper8 connect",
  "oper8 connect link",
  "oper8 connect login",
  "oper8 connect logout",
  "oper8 connect publish",
  "oper8 connect request",
  "oper8 connect request status",
  "oper8 connect request cancel",
  "oper8 connect status",
  "oper8 connect unlink",
];

export type FeedbackInput = typeof FeedbackInput.Type;
export type FeedbackReport = typeof FeedbackReport.Type;

// The shared resolver knows the presented tools; the prefix covers the rest, such as these.
// Codex also registers `oper8-app-direct` for oper8 tools it keeps out of Code Mode.
const OPER8_PREFIX = /^(?:mcp[-_]{1,2})?oper8[-_]?app(?:[-_]direct)?(?:_{1,2}|[.:/])/iu;

/** The bare name of a registered oper8 tool however a provider prefixed it, else undefined. */
export const resolveOper8ToolName = (name: string, toolNames: ReadonlyArray<string>) => {
  const tool = resolveOper8McpToolId(name) ?? name.replace(OPER8_PREFIX, "");
  if (toolNames.includes(tool)) return tool;
  // OpenCode 2 prefixes tools with `oper8-app-<thread>_`, underscores and all: the longest name wins.
  if (!/^oper8-app-/iu.test(name)) return undefined;
  return toolNames
    .filter((candidate) => name.endsWith(`_${candidate}`))
    .toSorted((a, b) => b.length - a.length)[0];
};

/**
 * The stored subject: an oper8 tool, a `oper8` command, or `general` for anything else. An agent names
 * what it had trouble with, such as a bundled CLI; refusing that loses the report, and storing it
 * would send its free text.
 */
export const resolveFeedbackSubject = (value: string, toolNames: ReadonlyArray<string>) => {
  const subject = value.trim();
  if (OPER8_CLI_COMMANDS.includes(subject)) return subject;
  return resolveOper8ToolName(subject, toolNames) ?? "general";
};
