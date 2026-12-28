// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-fetch, effecttsgo/extends-native-error, effecttsgo/global-timers -- MCP servers are local programs and local HTTP endpoints, spoken to in plain JSON-RPC.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

/**
 * Symon's way to the MCP servers on this computer. The brain on its computer cannot reach them, so it
 * asks this app (see symonJobs.ts), which opens one short session per request and closes it.
 */
export type SymonMcpServer =
  | {
      readonly kind: "stdio";
      readonly command: string;
      readonly args: ReadonlyArray<string>;
      readonly env: Readonly<Record<string, string>>;
    }
  | {
      readonly kind: "http";
      readonly url: string;
      readonly headers: Readonly<Record<string, string>>;
    };

/** The app itself answers as `oper8`; the brain has its own oper8 tool for that. */
const SKIPPED = new Set(["oper8", "oper8-app", "oper8"]);
const PROTOCOL = "2025-06-18";
const LIST_TIMEOUT_MS = 30_000;
const CALL_TIMEOUT_MS = 140_000;
const RESULT_CHARS = 20_000;

const stringRecord = (value: unknown): Record<string, string> =>
  value && typeof value === "object"
    ? Object.fromEntries(
        Object.entries(value).filter(
          (entry): entry is [string, string] => typeof entry[1] === "string",
        ),
      )
    : {};

/**
 * The servers Symon may use: the user-level MCP servers in Claude Code's settings, which is where
 * the owner keeps them. `O8_SYMON_MCP_CONFIG` points at another file of the same shape.
 */
export function readSymonMcpServers(
  path = process.env.O8_SYMON_MCP_CONFIG?.trim() || NodePath.join(NodeOS.homedir(), ".claude.json"),
): Map<string, SymonMcpServer> {
  const servers = new Map<string, SymonMcpServer>();
  let raw: unknown;
  try {
    raw = JSON.parse(NodeFS.readFileSync(path, "utf8"));
  } catch {
    return servers;
  }
  const entries = (raw as { mcpServers?: Record<string, unknown> })?.mcpServers ?? {};
  for (const [name, value] of Object.entries(entries)) {
    if (SKIPPED.has(name) || !value || typeof value !== "object") continue;
    const v = value as Record<string, unknown>;
    if (
      typeof v.url === "string" &&
      (v.type === "http" || v.type === "streamable-http" || v.type === undefined)
    )
      servers.set(name, { kind: "http", url: v.url, headers: stringRecord(v.headers) });
    else if (typeof v.command === "string")
      servers.set(name, {
        kind: "stdio",
        command: v.command,
        args: Array.isArray(v.args) ? v.args.filter((a): a is string => typeof a === "string") : [],
        env: stringRecord(v.env),
      });
  }
  return servers;
}

type Rpc = (method: string, params?: unknown) => Promise<any>;
type Session = {
  readonly rpc: Rpc;
  readonly notify: (method: string) => Promise<void>;
  readonly close: () => void;
};

class McpFailure extends Error {}

/** An app opened from the Dock has a short PATH; local servers often live in these. */
const widePath = () => {
  const extra = [
    "/usr/local/bin",
    "/opt/homebrew/bin",
    NodePath.join(NodeOS.homedir(), ".local/bin"),
  ];
  const current = (process.env.PATH ?? "").split(":").filter(Boolean);
  return [...current, ...extra.filter((dir) => !current.includes(dir))].join(":");
};

function openStdio(server: Extract<SymonMcpServer, { kind: "stdio" }>, timeoutMs: number): Session {
  const child = NodeChildProcess.spawn(server.command, [...server.args], {
    env: { ...process.env, PATH: widePath(), ...server.env },
    stdio: ["pipe", "pipe", "ignore"],
  });
  const waiting = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  let buffer = "";
  let nextId = 1;
  const failAll = (error: Error) => {
    for (const w of waiting.values()) w.reject(error);
    waiting.clear();
  };
  child.on("error", () => failAll(new McpFailure("the server could not start")));
  child.on("exit", () => failAll(new McpFailure("the server stopped")));
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    buffer += chunk;
    let at: number;
    while ((at = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, at).trim();
      buffer = buffer.slice(at + 1);
      if (!line) continue;
      let message: any;
      try {
        message = JSON.parse(line);
      } catch {
        continue;
      }
      const pending = typeof message?.id === "number" ? waiting.get(message.id) : undefined;
      if (!pending) continue;
      waiting.delete(message.id);
      if (message.error) pending.reject(new McpFailure(String(message.error.message ?? "error")));
      else pending.resolve(message.result);
    }
  });
  const write = (message: unknown) => child.stdin.write(`${JSON.stringify(message)}\n`);
  const rpc: Rpc = (method, params) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      const timer = setTimeout(() => {
        waiting.delete(id);
        reject(new McpFailure(`no answer in ${Math.round(timeoutMs / 1000)} s`));
      }, timeoutMs);
      waiting.set(id, {
        resolve: (v) => (clearTimeout(timer), resolve(v)),
        reject: (e) => (clearTimeout(timer), reject(e)),
      });
      write({ jsonrpc: "2.0", id, method, ...(params === undefined ? {} : { params }) });
    });
  return {
    rpc,
    notify: async (method) => void write({ jsonrpc: "2.0", method }),
    close: () => {
      child.stdin.end();
      child.kill();
    },
  };
}

/** Reads a JSON-RPC answer that came as JSON or as a server-sent event stream. */
async function readAnswer(response: Response, id: number) {
  const type = response.headers.get("content-type") ?? "";
  const text = await response.text();
  const messages = type.includes("text/event-stream")
    ? text
        .split(/\r?\n\r?\n/)
        .map((event) =>
          event
            .split(/\r?\n/)
            .filter((l) => l.startsWith("data:"))
            .map((l) => l.slice(5).trimStart())
            .join("\n"),
        )
        .filter(Boolean)
        .flatMap((data) => {
          try {
            return [JSON.parse(data)];
          } catch {
            return [];
          }
        })
    : [JSON.parse(text)];
  const message = messages.flat().find((m: any) => m?.id === id);
  if (!message) throw new McpFailure("the server sent no answer");
  if (message.error) throw new McpFailure(String(message.error.message ?? "error"));
  return message.result;
}

function openHttp(server: Extract<SymonMcpServer, { kind: "http" }>, timeoutMs: number): Session {
  let sessionId: string | null = null;
  let nextId = 1;
  const post = (body: unknown) =>
    fetch(server.url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": PROTOCOL,
        ...server.headers,
        ...(sessionId ? { "mcp-session-id": sessionId } : {}),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  const rpc: Rpc = async (method, params) => {
    const id = nextId++;
    let response: Response;
    try {
      response = await post({
        jsonrpc: "2.0",
        id,
        method,
        ...(params === undefined ? {} : { params }),
      });
    } catch {
      throw new McpFailure("the server did not answer");
    }
    if (!response.ok) throw new McpFailure(`the server answered ${response.status}`);
    sessionId = response.headers.get("mcp-session-id") ?? sessionId;
    return readAnswer(response, id);
  };
  return {
    rpc,
    notify: async (method) => {
      await post({ jsonrpc: "2.0", method }).catch(() => undefined);
    },
    close: () => {
      if (sessionId)
        void fetch(server.url, {
          method: "DELETE",
          headers: { ...server.headers, "mcp-session-id": sessionId },
        }).catch(() => undefined);
    },
  };
}

async function withSession<T>(
  server: SymonMcpServer,
  timeoutMs: number,
  use: (rpc: Rpc) => Promise<T>,
) {
  const session =
    server.kind === "stdio" ? openStdio(server, timeoutMs) : openHttp(server, timeoutMs);
  try {
    await session.rpc("initialize", {
      protocolVersion: PROTOCOL,
      capabilities: {},
      clientInfo: { name: "symon", version: "1" },
    });
    await session.notify("notifications/initialized");
    return await use(session.rpc);
  } finally {
    session.close();
  }
}

const clip = (text: string, most: number) =>
  text.length > most ? `${text.slice(0, most)}…` : text;

type Tool = { name: string; description?: string; inputSchema?: unknown };

async function listTools(server: SymonMcpServer): Promise<Tool[]> {
  return withSession(server, LIST_TIMEOUT_MS, async (rpc) => {
    const tools: Tool[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 10; page++) {
      const result = await rpc("tools/list", cursor ? { cursor } : {});
      tools.push(...(Array.isArray(result?.tools) ? result.tools : []));
      cursor = typeof result?.nextCursor === "string" ? result.nextCursor : undefined;
      if (!cursor) break;
    }
    return tools;
  });
}

const failureText = (error: unknown) => (error instanceof McpFailure ? error.message : "it failed");

/** action "servers": every server and its tool names, or one server's tools with their inputs. */
export async function describeSymonMcp(
  servers: Map<string, SymonMcpServer>,
  only?: string,
): Promise<string> {
  if (servers.size === 0) return "No MCP servers are set up on this computer.";
  if (only !== undefined) {
    const server = servers.get(only);
    if (!server) return `No server is named ${only}. Servers: ${[...servers.keys()].join(", ")}.`;
    try {
      const tools = await listTools(server);
      if (tools.length === 0) return `${only} offers no tools.`;
      return tools
        .map((t) =>
          [
            `${t.name}: ${clip((t.description ?? "").replace(/\s+/g, " ").trim(), 300)}`,
            `  input: ${clip(JSON.stringify(t.inputSchema ?? {}), 1500)}`,
          ].join("\n"),
        )
        .join("\n");
    } catch (error) {
      return `${only} could not be reached: ${failureText(error)}.`;
    }
  }
  const lines = await Promise.all(
    [...servers.entries()].map(async ([name, server]) => {
      try {
        const tools = await listTools(server);
        return `${name}: ${tools.map((t) => t.name).join(", ") || "no tools"}`;
      } catch (error) {
        return `${name}: unreachable (${failureText(error)})`;
      }
    }),
  );
  return `${lines.join("\n")}\nAsk for one server to see its tools' inputs.`;
}

/** action "call": runs one tool and returns its text, clipped. */
export async function callSymonMcp(
  servers: Map<string, SymonMcpServer>,
  name: string,
  tool: string,
  args: string,
): Promise<{ ok: boolean; text: string }> {
  const server = servers.get(name);
  if (!server)
    return {
      ok: false,
      text: `No server is named ${name}. Servers: ${[...servers.keys()].join(", ")}.`,
    };
  let input: unknown;
  try {
    input = JSON.parse(args || "{}");
  } catch {
    return { ok: false, text: "arguments must be a JSON object." };
  }
  if (!input || typeof input !== "object" || Array.isArray(input))
    return { ok: false, text: "arguments must be a JSON object." };
  try {
    const result = await withSession(server, CALL_TIMEOUT_MS, (rpc) =>
      rpc("tools/call", { name: tool, arguments: input }),
    );
    const parts: string[] = (Array.isArray(result?.content) ? result.content : []).map(
      (part: any) =>
        part?.type === "text"
          ? String(part.text)
          : part?.type === "resource" && typeof part.resource?.text === "string"
            ? part.resource.text
            : `[${part?.type ?? "content"} omitted]`,
    );
    if (parts.length === 0 && result?.structuredContent !== undefined)
      parts.push(JSON.stringify(result.structuredContent));
    const text = clip(parts.join("\n").trim() || "(no output)", RESULT_CHARS);
    return result?.isError
      ? { ok: false, text: `The tool reported an error: ${text}` }
      : { ok: true, text };
  } catch (error) {
    return { ok: false, text: `${name} could not run ${tool}: ${failureText(error)}.` };
  }
}
