// oxlint-disable effecttsgo/node-builtin-import -- fake MCP servers are a local script and a local HTTP listener.
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  callSymonMcp,
  describeSymonMcp,
  readSymonMcpServers,
  type SymonMcpServer,
} from "./symonMcp.ts";

const TOOLS = [
  {
    name: "echo",
    description: "Says it back",
    inputSchema: { type: "object", properties: { text: { type: "string" } } },
  },
  { name: "boom", description: "Fails", inputSchema: { type: "object" } },
];

/** Answers one JSON-RPC request the way a small MCP server does. */
const answer = (message: { id?: number; method: string; params?: any }) => {
  if (message.method === "initialize")
    return {
      protocolVersion: "2025-06-18",
      capabilities: { tools: {} },
      serverInfo: { name: "fake", version: "1" },
    };
  if (message.method === "tools/list") return { tools: TOOLS };
  if (message.method === "tools/call" && message.params?.name === "echo")
    return {
      content: [
        { type: "text", text: `said ${message.params.arguments.text}` },
        { type: "image", data: "x" },
      ],
    };
  return { content: [{ type: "text", text: "it broke" }], isError: true };
};

const dirs: string[] = [];
const servers: NodeHttp.Server[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) NodeFS.rmSync(dir, { recursive: true, force: true });
  for (const server of servers.splice(0)) server.close();
});

const stdioServer = (): SymonMcpServer => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "symon-mcp-"));
  dirs.push(dir);
  const script = NodePath.join(dir, "server.mjs");
  NodeFS.writeFileSync(
    script,
    `const answer = ${answer.toString()};
const TOOLS = ${JSON.stringify(TOOLS)};
let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  let at;
  while ((at = buffer.indexOf("\\n")) >= 0) {
    const message = JSON.parse(buffer.slice(0, at));
    buffer = buffer.slice(at + 1);
    if (message.id === undefined) continue;
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: message.id, result: answer(message) }) + "\\n");
  }
});`,
  );
  return { kind: "stdio", command: process.execPath, args: [script], env: {} };
};

/** An HTTP server that answers in server-sent events and hands out a session id. */
const httpServer = async (): Promise<SymonMcpServer & { seen: string[] }> => {
  const seen: string[] = [];
  const server = NodeHttp.createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      if (request.method !== "POST") return void response.writeHead(200).end();
      const message = JSON.parse(body);
      seen.push(
        `${message.method} ${request.headers["mcp-session-id"] ?? "-"} ${request.headers.authorization ?? "-"}`,
      );
      if (message.id === undefined) return void response.writeHead(202).end();
      response.writeHead(200, { "content-type": "text/event-stream", "mcp-session-id": "s1" });
      response.end(
        `event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: message.id, result: answer(message) })}\n\n`,
      );
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  return {
    kind: "http",
    url: `http://127.0.0.1:${port}/mcp`,
    headers: { authorization: "Bearer t" },
    seen,
  };
};

describe("symonMcp", () => {
  it("reads user-level servers from Claude Code's settings and leaves out the app itself", () => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "symon-mcp-config-"));
    dirs.push(dir);
    const path = NodePath.join(dir, "claude.json");
    NodeFS.writeFileSync(
      path,
      JSON.stringify({
        mcpServers: {
          oper8: { type: "http", url: "http://127.0.0.1:3773/mcp" },
          lumptools: { type: "http", url: "http://127.0.0.1:18796/mcp", headers: { x: "1" } },
          obsidian: {
            type: "stdio",
            command: "obsidian-mcp",
            args: ["/vault", 4],
            env: { A: "b" },
          },
          broken: { type: "stdio" },
        },
        projects: { "/x": { mcpServers: { other: { command: "x" } } } },
      }),
    );
    const read = readSymonMcpServers(path);
    expect([...read.keys()]).toEqual(["lumptools", "obsidian"]);
    expect(read.get("obsidian")).toEqual({
      kind: "stdio",
      command: "obsidian-mcp",
      args: ["/vault"],
      env: { A: "b" },
    });
    expect(readSymonMcpServers(NodePath.join(dir, "missing.json")).size).toBe(0);
  });

  it("lists and calls a tool on a local program", async () => {
    const all = new Map([["fake", stdioServer()]]);
    expect(await describeSymonMcp(all)).toContain("fake: echo, boom");
    expect(await describeSymonMcp(all, "fake")).toContain("echo: Says it back");
    expect(await callSymonMcp(all, "fake", "echo", '{"text":"hi"}')).toEqual({
      ok: true,
      text: "said hi\n[image omitted]",
    });
    expect(await callSymonMcp(all, "fake", "boom", "{}")).toEqual({
      ok: false,
      text: "The tool reported an error: it broke",
    });
  });

  it("speaks streamable HTTP with the session id and the configured headers", async () => {
    const server = await httpServer();
    const all = new Map<string, SymonMcpServer>([["web", server]]);
    expect(await callSymonMcp(all, "web", "echo", '{"text":"yo"}')).toEqual({
      ok: true,
      text: "said yo\n[image omitted]",
    });
    expect(server.seen).toEqual([
      "initialize - Bearer t",
      "notifications/initialized s1 Bearer t",
      "tools/call s1 Bearer t",
    ]);
  });

  it("names the problem when a server, its arguments or the program are wrong", async () => {
    const all = new Map<string, SymonMcpServer>([
      ["gone", { kind: "stdio", command: "/nonexistent/mcp-server", args: [], env: {} }],
    ]);
    expect((await callSymonMcp(all, "nope", "x", "{}")).text).toMatch(/No server is named nope/);
    expect((await callSymonMcp(all, "gone", "x", "[1]")).text).toBe(
      "arguments must be a JSON object.",
    );
    expect(await callSymonMcp(all, "gone", "x", "{}")).toEqual({
      ok: false,
      text: "gone could not run x: the server could not start.",
    });
    expect(await describeSymonMcp(all)).toContain("gone: unreachable (the server could not start)");
    expect(await describeSymonMcp(new Map())).toBe("No MCP servers are set up on this computer.");
  });
});
