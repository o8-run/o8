import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";

import * as McpToolAccess from "../../McpToolAccess.ts";
import * as O8Handlers from "./handlers.ts";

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
