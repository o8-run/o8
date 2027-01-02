import type { ProjectId, RunId, ThreadId } from "@oper8/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

export * as ServerConfig from "../config.ts";
export * as ServerEnvironment from "../environment/ServerEnvironment.ts";
export * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
export * as PreviewAutomationBroker from "../mcp/PreviewAutomationBroker.ts";
export * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
export * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
export * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
export * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
export * as ProviderRegistry from "../provider/ProviderRegistry.ts";

export interface O8FeatureMigration {
  readonly owner: string;
  readonly id: number;
  readonly name: string;
  readonly run: Effect.Effect<void, SqlError.SqlError, SqlClient.SqlClient>;
}

export interface O8TurnContextInput {
  readonly threadId: ThreadId;
  readonly projectId: ProjectId;
  readonly runId: RunId;
  readonly userText: string;
}

export type O8TurnContextResolver = (
  input: O8TurnContextInput,
) => Effect.Effect<string | undefined>;

export interface O8ServerFeature {
  readonly id: string;
  readonly migrations?: ReadonlyArray<O8FeatureMigration>;
  readonly layer?: Layer.Layer<never, never, never>;
  readonly mcpLayer?: Layer.Layer<never, never, never>;
}

export function defineO8ServerFeature(feature: O8ServerFeature): O8ServerFeature {
  return feature;
}

const turnContextResolvers = new Map<string, O8TurnContextResolver>();

/**
 * Registers a per-turn context resolver owned by an oper8 feature. Returning a non-empty
 * string prepends it to the provider turn prompt through `ProviderTurnStartService`.
 */
export function registerO8TurnContextResolver(
  id: string,
  resolver: O8TurnContextResolver,
): () => void {
  turnContextResolvers.set(id, resolver);
  return () => {
    turnContextResolvers.delete(id);
  };
}

export const hasO8TurnContextResolvers = (): boolean => turnContextResolvers.size > 0;

export const resolveO8TurnContext = Effect.fn("O8Extension.resolveTurnContext")(function* (
  input: O8TurnContextInput,
): Effect.fn.Return<string> {
  if (turnContextResolvers.size === 0) return "";
  const parts: Array<string> = [];
  for (const [id, resolver] of turnContextResolvers) {
    const resolved = yield* resolver(input).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("oper8 turn context resolver failed", { resolverId: id, cause }).pipe(
          Effect.as(undefined),
        ),
      ),
    );
    if (resolved !== undefined && resolved.trim() !== "") {
      parts.push(resolved.trim());
    }
  }
  return parts.join("\n\n");
});

type O8ThreadInCharge = (threadId: ThreadId) => Effect.Effect<ThreadId>;
let threadInCharge: O8ThreadInCharge | null = null;

/** Registers who knows which chat carries on the work of another. */
export function registerO8ThreadInCharge(resolver: O8ThreadInCharge): () => void {
  threadInCharge = resolver;
  return () => {
    if (threadInCharge === resolver) threadInCharge = null;
  };
}

/** The chat a message for this one belongs in: the newest that carries its work on, or itself. */
export const o8ThreadInCharge = (threadId: ThreadId): Effect.Effect<ThreadId> =>
  threadInCharge === null ? Effect.succeed(threadId) : threadInCharge(threadId);

export { runO8FeatureMigrations } from "./featureMigrations.ts";
