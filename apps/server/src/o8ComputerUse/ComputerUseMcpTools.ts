import { OrchestratorMcpFailure } from "@oper8/contracts/orchestratorMcp";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";

import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../mcp/McpToolAccess.ts";
import { assertBroadestAccess, readCaller } from "../mcp/threadAccess.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ComputerUseService from "./ComputerUseService.ts";

const deps = [
  McpInvocationContext.McpInvocationContext,
  ThreadManagementService.ThreadManagementService,
  ComputerUseService.ComputerUseService,
];

const O8ComputerStatusTool = Tool.make("o8_computer_status", {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: deps,
  description:
    "Check whether guarded desktop computer use and the managed Chrome CDP host are enabled and available.",
  success: Schema.Struct({
    enabled: Schema.Boolean,
    allowCoordinateFallback: Schema.Boolean,
    sidecarAvailable: Schema.Boolean,
    chromeRunning: Schema.Boolean,
    chromeDebuggingPort: Schema.NullOr(Schema.Number),
    blockedSensitiveAppRules: Schema.Number,
  }),
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);

const O8ComputerListAppsTool = Tool.make("o8_computer_list_apps", {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: deps,
  description: "List visible desktop applications and windows via open-computer-use.",
  success: Schema.Struct({ output: Schema.String }),
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const O8ComputerGetAppStateTool = Tool.make("o8_computer_get_app_state", {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: deps,
  description:
    "Inspect a desktop application's accessibility tree and element indexes. Password managers and OS auth prompts are blocked.",
  parameters: Schema.Struct({
    app: Schema.String.check(Schema.isMinLength(1)),
  }),
  success: Schema.Struct({ output: Schema.String }),
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const O8ComputerClickTool = Tool.make("o8_computer_click", {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: deps,
  description:
    "Click an element in a desktop app by elementIndex (or x/y only when coordinate fallback is enabled in Settings → Tools).",
  parameters: Schema.Struct({
    app: Schema.String.check(Schema.isMinLength(1)),
    elementIndex: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
    x: Schema.optionalKey(Schema.Number),
    y: Schema.optionalKey(Schema.Number),
  }),
  success: Schema.Struct({ output: Schema.String }),
}).annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const O8ComputerTypeTool = Tool.make("o8_computer_type", {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: deps,
  description: "Type text into a desktop application (sensitive credential apps are blocked).",
  parameters: Schema.Struct({
    app: Schema.String.check(Schema.isMinLength(1)),
    text: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(4_000)),
    elementIndex: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  }),
  success: Schema.Struct({ output: Schema.String }),
}).annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const O8ComputerUseToolkit = Toolkit.make(
  O8ComputerStatusTool,
  O8ComputerListAppsTool,
  O8ComputerGetAppStateTool,
  O8ComputerClickTool,
  O8ComputerTypeTool,
);

const mapError = <A, R>(effect: Effect.Effect<A, { readonly message: string }, R>) =>
  effect.pipe(
    Effect.mapError(
      (error) => new OrchestratorMcpFailure({ code: "invalid_request", message: error.message }),
    ),
  );

/**
 * The desktop holds terminals and every open window, so only a caller with full access reaches it.
 * oper8's tools are pre-approved, so no mode would stop to ask about a click or a keystroke.
 */
const onDesktop = <P, A, E, R>(handle: (params: P) => Effect.Effect<A, E, R>) =>
  McpToolAccess.writesOwnerWork("use this computer's desktop", handle);

export const layerHandlers = McpToolAccess.toLayer(O8ComputerUseToolkit, {
  o8_computer_status: McpToolAccess.reads(() =>
    Effect.gen(function* () {
      const service = yield* ComputerUseService.ComputerUseService;
      const snap = yield* service.getSnapshot;
      const mayDrive = yield* readCaller().pipe(
        Effect.flatMap((caller) => assertBroadestAccess(caller, "use this computer's desktop")),
        Effect.isSuccess,
      );
      return {
        enabled: snap.settings.enabled,
        allowCoordinateFallback: snap.settings.allowCoordinateFallback,
        sidecarAvailable: snap.resolvedBinaryPath !== null,
        chromeRunning: snap.chromeRunning,
        chromeDebuggingPort: mayDrive ? snap.chromeDebuggingPort : null,
        blockedSensitiveAppRules: snap.blockedSensitiveAppRules,
      };
    }),
  ),
  o8_computer_list_apps: onDesktop(() =>
    Effect.gen(function* () {
      const service = yield* ComputerUseService.ComputerUseService;
      const output = yield* mapError(
        service.callDesktopTool({ backendName: "list_apps", args: {} }),
      );
      return { output };
    }),
  ),
  o8_computer_get_app_state: onDesktop(({ app }) =>
    Effect.gen(function* () {
      const service = yield* ComputerUseService.ComputerUseService;
      const output = yield* mapError(
        service.callDesktopTool({ backendName: "get_app_state", args: { app }, app }),
      );
      return { output };
    }),
  ),
  o8_computer_click: onDesktop(({ app, elementIndex, x, y }) =>
    Effect.gen(function* () {
      const service = yield* ComputerUseService.ComputerUseService;
      const args: Record<string, unknown> = { app };
      if (elementIndex !== undefined) args.elementIndex = elementIndex;
      if (x !== undefined) args.x = x;
      if (y !== undefined) args.y = y;
      const output = yield* mapError(
        service.callDesktopTool({
          backendName: "click",
          args,
          app,
          ...(elementIndex === undefined ? {} : { elementIndex }),
          ...(x === undefined ? {} : { x }),
          ...(y === undefined ? {} : { y }),
        }),
      );
      return { output };
    }),
  ),
  o8_computer_type: onDesktop(({ app, text, elementIndex }) =>
    Effect.gen(function* () {
      const service = yield* ComputerUseService.ComputerUseService;
      const args: Record<string, unknown> = { app, text };
      if (elementIndex !== undefined) args.elementIndex = elementIndex;
      const output = yield* mapError(
        service.callDesktopTool({
          backendName: "type",
          args,
          app,
          ...(elementIndex === undefined ? {} : { elementIndex }),
        }),
      );
      return { output };
    }),
  ),
});
