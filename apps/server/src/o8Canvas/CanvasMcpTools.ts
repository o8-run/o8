import { ThreadId } from "@oper8/contracts/baseSchemas";
import {
  type O8CanvasAction,
  O8CanvasBackdrop,
  O8CanvasLayout,
  O8CanvasPane,
  O8CanvasSide,
  O8CanvasTool as O8CanvasToolName,
} from "@oper8/contracts/o8Canvas";
import { OrchestratorMcpFailure } from "@oper8/contracts/orchestratorMcp";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";

import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../mcp/McpToolAccess.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as CanvasService from "./CanvasService.ts";

const Text = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(4096));

export const Parameters = Schema.Struct({
  action: Schema.Literals([
    "list",
    "open",
    "move",
    "resize",
    "close",
    "tidy",
    "arrange",
    "save",
    "restore",
    "stack",
    "spread",
    "backdrop",
  ]),
  layout: Schema.optionalKey(
    O8CanvasLayout.annotate({
      description:
        "arrange: tiled puts panes edge to edge; free makes them loose cards on an open canvas, which may overlap.",
    }),
  ),
  name: Schema.optionalKey(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(60)).annotate({
      description:
        "save: keep the canvas as it is now under this name, in place of the layout that had it. restore: put that layout back.",
    }),
  ),
  threadId: Schema.optionalKey(Text.annotate({ description: "open: this thread." })),
  path: Schema.optionalKey(
    Text.annotate({
      description:
        "open, or backdrop with a photo: this file, by absolute path. Photos and videos show whole, HTML as a page; Markdown, code, PDFs and other files open in the file viewer.",
    }),
  ),
  url: Schema.optionalKey(
    Text.annotate({
      description: "open: this web page, in your own browser, so preview_* tools can drive it.",
    }),
  ),
  tool: Schema.optionalKey(
    Schema.Literals([...O8CanvasToolName.literals, "map"]).annotate({
      description:
        "open: a tool of your thread. files is the project's folders, map its code as blocks with who uses whom and where agents work, changes its diff, notes its o8.md. symon is the person's Symon card.",
    }),
  ),
  pane: Schema.optionalKey(
    Text.annotate({
      description:
        "move, resize, close, stack, spread, or open to bring forward a pane that is already there.",
    }),
  ),
  onto: Schema.optionalKey(
    Text.annotate({
      description: "stack: the photo or video pane to lay `pane` on. spread undoes a stack.",
    }),
  ),
  backdrop: Schema.optionalKey(
    O8CanvasBackdrop.annotate({
      description:
        "backdrop: what the canvas is drawn on. waves (moving paper), aurora and ink move slowly behind the whole window. photo is the one used last; give a path for a new one.",
    }),
  ),
  beside: Schema.optionalKey(
    Text.annotate({
      description: "open: the pane to open next to. Leave it out to use the best free spot.",
    }),
  ),
  side: Schema.optionalKey(
    O8CanvasSide.annotate({
      description: "open: which side of `beside`, or of main. Default right.",
    }),
  ),
  x: Schema.optionalKey(
    Schema.Finite.annotate({
      description:
        "move, free layout only: the pane's left edge, in percent of what is in view. This canvas has no edges: below 0 or above 100 is fine, and the view follows.",
    }),
  ),
  y: Schema.optionalKey(Schema.Finite.annotate({ description: "move: its top edge, in percent." })),
  width: Schema.optionalKey(
    Schema.Finite.annotate({ description: "resize: percent of the workspace's width." }),
  ),
  height: Schema.optionalKey(
    Schema.Finite.annotate({ description: "resize: percent of the workspace's height." }),
  ),
});

const O8CanvasTool = Tool.make("o8_canvas", {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    CanvasService.CanvasService,
  ],
  description:
    "Arrange the canvas in the person's open oper8 window: up to 9 tiled panes, or 24 loose cards, each a thread, photo, video, file, web page, terminal, pull request, issue, or the thread's changes, notes, subagents or code map. Use it when they ask to see things side by side or to change the layout. To show something you made, save it as a file on this computer and open its path: Markdown for writing, one HTML file for a page or a dashboard. The canvas is this window, so an artifact or a published page does not land on it. `list` first: it returns the layout, the names of saved layouts, and each pane's id, place and size in percent. \"main\" is the chat they opened: tiled, it cannot be closed; free, closing it only puts it away. Every action returns the panes as they are after it. Closing a pane stops nothing: its thread, page or terminal goes back where it was. `tidy` lines everything up evenly.",
  parameters: Parameters,
  success: Schema.Struct({
    layout: O8CanvasLayout,
    backdrop: Schema.optionalKey(O8CanvasBackdrop),
    saved: Schema.Array(Schema.String),
    panes: Schema.Array(O8CanvasPane),
  }),
})
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const O8CanvasToolkit = Toolkit.make(O8CanvasTool);

/** The same tool, told to Symon, who has no thread of its own. */
export const describeForSymon = () =>
  [
    `canvas: ${O8CanvasTool.description} From here a file, page or tool opens as the chat the person has open.`,
    `  input: ${JSON.stringify(Tool.getJsonSchema(O8CanvasTool))}`,
  ].join("\n");

const refuse = (message: string) =>
  Effect.fail(new OrchestratorMcpFailure({ code: "invalid_request", message }));

const toAction = (
  input: typeof Parameters.Type,
): Effect.Effect<O8CanvasAction, OrchestratorMcpFailure> => {
  const {
    action,
    backdrop,
    beside,
    layout,
    name,
    onto,
    pane,
    path,
    side,
    threadId,
    tool,
    url,
    width,
    height,
    x,
    y,
  } = input;
  if (action === "list" || action === "tidy") return Effect.succeed({ _tag: action });
  if (action === "save" || action === "restore") {
    const kept = name?.trim();
    return kept ? Effect.succeed({ _tag: action, name: kept }) : refuse(`Give ${action} a name.`);
  }
  if (action === "arrange") {
    return layout === undefined
      ? refuse("Give arrange a layout, tiled or free.")
      : Effect.succeed({ _tag: "arrange", layout });
  }
  if (action === "backdrop") {
    if (path) return Effect.succeed({ _tag: "backdropPhoto", path });
    return backdrop === undefined
      ? refuse("Give backdrop a backdrop, or the path of a photo.")
      : Effect.succeed({ _tag: "backdrop", backdrop });
  }
  if (action === "open") {
    const shown = [
      ...(threadId ? [{ _tag: "thread" as const, threadId: ThreadId.make(threadId) }] : []),
      ...(path ? [{ _tag: "file" as const, path }] : []),
      ...(url ? [{ _tag: "web" as const, url }] : []),
      ...(tool === "map"
        ? [{ _tag: "tool" as const, tool: "files" as const, map: true }]
        : tool
          ? [{ _tag: "tool" as const, tool }]
          : []),
      ...(pane ? [{ _tag: "pane" as const, pane }] : []),
    ];
    const [only] = shown;
    if (only === undefined || shown.length > 1)
      return refuse("Give open exactly one of threadId, path, url, tool or pane.");
    return Effect.succeed({
      _tag: "open",
      shown: only,
      ...(beside === undefined ? {} : { beside }),
      ...(side === undefined ? {} : { side }),
    });
  }
  if (!pane) return refuse(`Give ${action} a pane. List the canvas for their ids.`);
  if (action === "close" || action === "spread") return Effect.succeed({ _tag: action, pane });
  if (action === "stack")
    return onto
      ? Effect.succeed({ _tag: "stack", pane, onto })
      : refuse("Give stack the pane to lay it onto.");
  if (action === "move") {
    return x === undefined || y === undefined
      ? refuse("Give move an x and a y, in percent.")
      : Effect.succeed({ _tag: "move", pane, x, y });
  }
  if (width === undefined && height === undefined)
    return refuse("Give resize a width or a height, in percent.");
  if ([width, height].some((size) => size !== undefined && (size < 1 || size > 100)))
    return refuse("Sizes are percentages, 1 to 100.");
  return Effect.succeed({
    _tag: "resize",
    pane,
    ...(width === undefined ? {} : { width }),
    ...(height === undefined ? {} : { height }),
  });
};

export const arrangeCanvas = Effect.fn("CanvasMcpTools.arrangeCanvas")(function* (
  asker: ThreadId | null,
  input: typeof Parameters.Type,
) {
  const action = yield* toAction(input);
  if (action._tag === "open" && action.shown._tag === "thread") {
    const threads = yield* ThreadManagementService.ThreadManagementService;
    const { threadId } = action.shown;
    const shell = yield* threads.getThreadShell(threadId).pipe(Effect.orElseSucceed(() => null));
    if (shell === null) return yield* refuse(`There is no thread ${threadId} here.`);
  }
  const canvas = yield* CanvasService.CanvasService;
  const { error, ...shown } = yield* canvas.run(asker, action);
  return error === null ? shown : yield* refuse(error);
});

export const layerHandlers = McpToolAccess.toLayer(O8CanvasToolkit, {
  o8_canvas: McpToolAccess.actsAsCaller(
    (input) =>
      Effect.gen(function* () {
        const scope = yield* McpInvocationContext.McpInvocationContext;
        const { thread } = yield* McpInvocationContext.requireThreadScope(scope, "This tool");
        return yield* arrangeCanvas(thread.threadId, input);
      }),
    { linkedCallers: { refused: "change the canvas here" } },
  ),
});
