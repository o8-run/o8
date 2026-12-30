import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { AuthOrchestrationOperateScope, EnvironmentAuthorizationError } from "./auth.ts";
import { ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";

export const O8CanvasSide = Schema.Literals(["left", "right", "top", "bottom"]);
export type O8CanvasSide = typeof O8CanvasSide.Type;

const Percent = Schema.Finite.check(Schema.isBetween({ minimum: 1, maximum: 100 }));

export const O8CanvasTool = Schema.Literals([
  "terminal",
  "files",
  "changes",
  "notes",
  "subagents",
  "symon",
]);

export const O8CanvasBackdrop = Schema.Literals([
  "dots",
  "grid",
  "paper",
  "glow",
  "plain",
  "waves",
  "aurora",
  "ink",
  "photo",
]);

/** Panes side by side, or loose cards on an open canvas. */
export const O8CanvasLayout = Schema.Literals(["tiled", "free"]);

const LayoutName = TrimmedNonEmptyString.check(Schema.isMaxLength(60));

/** What opens: a thread, a file on this environment's disk, a web page, a tool, or a pane already there. */
const Shown = Schema.Union([
  Schema.TaggedStruct("thread", { threadId: ThreadId }),
  Schema.TaggedStruct("file", {
    path: TrimmedNonEmptyString.check(Schema.isMaxLength(4096)),
  }),
  Schema.TaggedStruct("web", { url: TrimmedNonEmptyString.check(Schema.isMaxLength(4096)) }),
  Schema.TaggedStruct("tool", {
    tool: Schema.Literals([...O8CanvasTool.literals, "reviews"]),
    /** With files, the map of the code. A window from before it shows the folders instead. */
    map: Schema.optionalKey(Schema.Boolean),
  }),
  Schema.TaggedStruct("pane", { pane: TrimmedNonEmptyString }),
]);

export const O8CanvasAction = Schema.Union([
  Schema.TaggedStruct("list", {}),
  Schema.TaggedStruct("open", {
    shown: Shown,
    /** Without either, the window picks the spot. */
    beside: Schema.optionalKey(TrimmedNonEmptyString),
    side: Schema.optionalKey(O8CanvasSide),
  }),
  /** Makes a thread the open chat, in place of the one that is. */
  Schema.TaggedStruct("goTo", { threadId: ThreadId }),
  Schema.TaggedStruct("tidy", {}),
  Schema.TaggedStruct("arrange", { layout: O8CanvasLayout }),
  /** Keeps the canvas as it is under a name, or puts back what was kept. */
  Schema.TaggedStruct("save", { name: LayoutName }),
  Schema.TaggedStruct("restore", { name: LayoutName }),
  /** Where the pane's top left corner goes, in the free layout. */
  Schema.TaggedStruct("move", {
    pane: TrimmedNonEmptyString,
    x: Schema.Finite,
    y: Schema.Finite,
  }),
  Schema.TaggedStruct("resize", {
    pane: TrimmedNonEmptyString,
    width: Schema.optionalKey(Percent),
    height: Schema.optionalKey(Percent),
  }),
  Schema.TaggedStruct("close", { pane: TrimmedNonEmptyString }),
  /** Lays a photo or video on another one, or gives each of a stack its own pane again. */
  Schema.TaggedStruct("stack", { pane: TrimmedNonEmptyString, onto: TrimmedNonEmptyString }),
  Schema.TaggedStruct("spread", { pane: TrimmedNonEmptyString }),
  Schema.TaggedStruct("backdrop", { backdrop: O8CanvasBackdrop }),
  Schema.TaggedStruct("backdropPhoto", {
    path: TrimmedNonEmptyString.check(Schema.isMaxLength(4096)),
  }),
]);
export type O8CanvasAction = typeof O8CanvasAction.Type;

/** Places and sizes are percentages of the workspace. */
export const O8CanvasPane = Schema.Struct({
  pane: Schema.String,
  kind: Schema.Literals([
    "thread",
    "photo",
    "video",
    "web",
    "terminal",
    "files",
    "changes",
    "notes",
    "subagents",
    "pull-request",
    "issue",
    "symon",
    "reviews",
  ]),
  /** Files as the map of the code. */
  map: Schema.optionalKey(Schema.Boolean),
  /** The thread a pane shows, or whose files, page or terminal it shows. */
  threadId: Schema.optionalKey(Schema.String),
  path: Schema.optionalKey(Schema.String),
  url: Schema.optionalKey(Schema.String),
  /** A web page's tab, for the browser tools. */
  tabId: Schema.optionalKey(Schema.String),
  name: Schema.optionalKey(Schema.String),
  x: Schema.Number,
  y: Schema.Number,
  width: Schema.Number,
  height: Schema.Number,
});
export type O8CanvasPane = typeof O8CanvasPane.Type;

export const O8CanvasResult = Schema.Struct({
  error: Schema.NullOr(Schema.String),
  layout: O8CanvasLayout,
  backdrop: Schema.optionalKey(O8CanvasBackdrop),
  /** The names of the saved layouts. */
  saved: Schema.Array(Schema.String),
  panes: Schema.Array(O8CanvasPane),
});
export type O8CanvasResult = typeof O8CanvasResult.Type;

export const O8CanvasRequest = Schema.Struct({
  requestId: Schema.String,
  /** The agent's own thread, which its files are read as. Symon has none: the open chat stands in. */
  threadId: Schema.NullOr(ThreadId),
  action: O8CanvasAction,
});
export type O8CanvasRequest = typeof O8CanvasRequest.Type;

const Host = Schema.Struct({ hostId: TrimmedNonEmptyString.check(Schema.isMaxLength(64)) });

export const O8_CANVAS_WS_METHODS = {
  /** A window whose canvas is on screen, waiting for what agents ask of it. */
  subscribe: "o8Canvas.subscribe",
  focus: "o8Canvas.focus",
  respond: "o8Canvas.respond",
} as const;

export const O8CanvasRpcs = [
  Rpc.make(O8_CANVAS_WS_METHODS.subscribe, {
    payload: Host,
    success: O8CanvasRequest,
    error: EnvironmentAuthorizationError,
    stream: true,
  }),
  Rpc.make(O8_CANVAS_WS_METHODS.focus, {
    payload: Host,
    success: Schema.Void,
    error: EnvironmentAuthorizationError,
  }),
  Rpc.make(O8_CANVAS_WS_METHODS.respond, {
    payload: Schema.Struct({ requestId: Schema.String, result: O8CanvasResult }),
    success: Schema.Void,
    error: EnvironmentAuthorizationError,
  }),
] as const;

export const O8_CANVAS_CLIENT_GUARDED_RPC_SCOPES = {
  [O8_CANVAS_WS_METHODS.focus]: AuthOrchestrationOperateScope,
  [O8_CANVAS_WS_METHODS.respond]: AuthOrchestrationOperateScope,
} as const;

export const O8_CANVAS_RPC_SCOPES = {
  ...O8_CANVAS_CLIENT_GUARDED_RPC_SCOPES,
  [O8_CANVAS_WS_METHODS.subscribe]: AuthOrchestrationOperateScope,
} as const;
