import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import type * as Tool from "effect/ai/Tool";

import { O8AskToolkit } from "../../../o8Ask/AskMcpTools.ts";
import { O8BotToolkit } from "../../../o8Bots/BotMcpTools.ts";
import { O8BriefToolkit } from "../../../o8Brief/BriefMcpTools.ts";
import { O8CanvasToolkit } from "../../../o8Canvas/CanvasMcpTools.ts";
import { O8ComputerUseToolkit } from "../../../o8ComputerUse/ComputerUseMcpTools.ts";
import { O8JobLineToolkit } from "../../../o8JobLine/JobLineMcpTools.ts";
import { advertisedJsonSchema } from "../../advertisedJsonSchema.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import * as O8Handlers from "./handlers.ts";
import { O8Toolkit } from "./tools.ts";

// The server builds this at startup and quits if a tool's access is declared wrong.
it.effect("builds oper8's toolkit the way the server does at startup", () =>
  Effect.gen(function* () {
    const built = yield* Layer.build(McpToolAccess.HandlersLayer.layer(O8Handlers.layer)).pipe(
      Effect.scoped,
      Effect.exit,
    );
    expect(Exit.isSuccess(built)).toBe(true);
  }),
);

// MCP takes only an object here. `Schema.Struct({})` is not one, and the server quits on it.
it("describes the inputs of every oper8 tool as an object", () => {
  const tools = [
    O8AskToolkit,
    O8BotToolkit,
    O8BriefToolkit,
    O8CanvasToolkit,
    O8ComputerUseToolkit,
    O8JobLineToolkit,
    O8Toolkit,
  ].flatMap((toolkit) => Object.values<Tool.Any>(toolkit.tools));
  expect(
    tools.filter((tool) => advertisedJsonSchema(tool).type !== "object").map(({ name }) => name),
  ).toEqual([]);
});
