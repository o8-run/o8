/** The one door every MCP request passes: keeps a limited caller to the projects its owner picked. */
import { ProjectId, ThreadId } from "@oper8/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as McpSchema from "effect/ai/McpSchema";

import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";

/** All a limited app gets. A tool added later stays out until it is known to respect the limit. */
const APP_TOOLS: ReadonlySet<string> = new Set([
  "orchestrator_capabilities",
  "oper8_project_list",
  "oper8_thread_launch",
  "oper8_thread_list",
  "oper8_thread_read",
  "oper8_thread_send",
  "oper8_thread_wait",
  "oper8_thread_interrupt",
]);

/** Reach past one project without naming it, so a limited app's chats do without them. */
const NOT_IN_APP_CHATS =
  /^(?:oper8_thread_search|oper8_thread_handoff|oper8_preview_list|oper8_(?:environment|mcp_server)\w*|list_scheduled_tasks|create_threads|request_secret|o8_(?:bot|computer|customer)_\w+|o8_status)$/;

interface Named {
  readonly projects: ReadonlySet<string>;
  readonly threads: ReadonlySet<string>;
  readonly environments: ReadonlySet<string>;
  readonly allProjects: boolean;
}

/** Everything a call names, however deep: `target.threadId`, `tasks[].projectId`. */
const namedIn = (args: unknown): Named => {
  const projects = new Set<string>();
  const threads = new Set<string>();
  const environments = new Set<string>();
  let allProjects = false;
  const add = (into: Set<string>, value: unknown) => {
    for (const id of Array.isArray(value) ? value : [value]) {
      if (typeof id === "string" && id !== "") into.add(id);
    }
  };
  const visit = (value: unknown): void => {
    if (typeof value !== "object" || value === null) return;
    for (const [key, field] of Object.entries(value)) {
      if (/projectIds?$/i.test(key)) add(projects, field);
      else if (/threadIds?$/i.test(key)) add(threads, field);
      else if (/environmentIds?$/i.test(key)) add(environments, field);
      else if (key === "allProjects" && field === true) allProjects = true;
      visit(field);
    }
  };
  visit(args);
  return { projects, threads, environments, allProjects };
};

const refuse = (message: string) => Effect.fail(new McpSchema.InvalidParams({ message }));
const OUTSIDE = "is not one of the projects the user lets connected apps see.";

interface Request {
  readonly method: string;
  readonly target: string;
  readonly payload: unknown;
}

/** Whether the caller may see or call `target`; `McpHttpServer` asks it for every request. */
export const make = Effect.gen(function* () {
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  // Untraced: it runs once per tool on every list request.
  return Effect.fnUntraced(function* ({ method, target, payload }: Request) {
    const found = yield* Effect.serviceOption(McpInvocationContext.McpInvocationContext);
    const scope = Option.getOrUndefined(found);
    const only = scope?.onlyProjects;
    if (scope === undefined || only === undefined) return true;
    const isApp = scope.thread === undefined;
    if (method !== "tools/call" && method !== "tools/list") return !isApp;
    if (isApp ? !APP_TOOLS.has(target) : NOT_IN_APP_CHATS.test(target)) return false;
    if (method === "tools/list") return true;

    const args = (payload as { readonly arguments?: unknown } | undefined)?.arguments;
    const named = namedIn(args);
    if ([...named.environments].some((id) => id !== scope.environmentId))
      return yield* refuse("Connected apps can only work on this computer.");
    if (named.allProjects)
      return yield* refuse("Pass one projectId. oper8_project_list names the ones you can see.");
    for (const id of named.projects) {
      if (!only.has(ProjectId.make(id))) return yield* refuse(`Project ${id} ${OUTSIDE}`);
    }
    // An app has no project of its own to fall back to.
    if (
      isApp &&
      named.projects.size === 0 &&
      (target === "oper8_thread_list" || target === "oper8_thread_launch")
    )
      return yield* refuse("Pass projectId. oper8_project_list names the ones you can see.");
    for (const id of named.threads) {
      const thread = yield* projections
        .getThreadShell(ThreadId.make(id))
        .pipe(Effect.orElseSucceed(() => null));
      if (thread === null || !only.has(thread.projectId))
        return yield* refuse(`The project of thread ${id} ${OUTSIDE}`);
    }
    return true;
  });
});
