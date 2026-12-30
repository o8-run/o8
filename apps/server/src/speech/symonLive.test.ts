// oxlint-disable effecttsgo/node-builtin-import -- the sign-in is a file the test writes.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import { afterEach, expect, vi } from "vite-plus/test";

import { SYMON_CALL_NOTE } from "@oper8/contracts/speech";

import { localCall, lockedCall, namesToExpect, openSymonLive } from "./symonLive.ts";

const jwt = (exp: number) =>
  ["e30", Buffer.from(JSON.stringify({ exp })).toString("base64url"), "signature".repeat(4)].join(
    ".",
  );

const codexHome = (auth: unknown) => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "symon-live-"));
  if (auth !== undefined)
    NodeFS.writeFileSync(NodePath.join(dir, "auth.json"), JSON.stringify(auth));
  vi.stubEnv("CODEX_HOME", dir);
};

const minted = () => {
  const fetch = vi.fn(
    async (_url: string | URL | Request, _init?: RequestInit) =>
      new Response(JSON.stringify({ value: "ek_test" }), { status: 200 }),
  );
  vi.stubGlobal("fetch", fetch);
  return fetch;
};

const savedKey = (key: string | null) => Effect.succeed(key === null ? null : Redacted.make(key));

const bearer = (fetch: ReturnType<typeof minted>) =>
  new Headers(fetch.mock.calls[0]?.[1]?.headers).get("authorization");

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it.effect("opens the call with the ChatGPT sign-in when it is current", () =>
  Effect.gen(function* () {
    const token = jwt(4_102_444_800);
    codexHome({ auth_mode: "chatgpt", tokens: { access_token: token } });
    const fetch = minted();
    const session = yield* openSymonLive(null, savedKey("sk-saved-key-0000000000"));
    expect(session).toMatchObject({ clientSecret: "ek_test", billing: "chatgpt" });
    expect(bearer(fetch)).toBe(`Bearer ${token}`);
  }),
);

it.effect("falls back to the saved OpenAI key when the sign-in has expired", () =>
  Effect.gen(function* () {
    codexHome({ auth_mode: "chatgpt", tokens: { access_token: jwt(1) } });
    const fetch = minted();
    const session = yield* openSymonLive(null, savedKey("sk-saved-key-0000000000"));
    expect(session.billing).toBe("api-key");
    expect(bearer(fetch)).toBe("Bearer sk-saved-key-0000000000");
  }),
);

it.effect("falls back to the saved OpenAI key when OpenAI refuses a current sign-in", () =>
  Effect.gen(function* () {
    codexHome({ auth_mode: "chatgpt", tokens: { access_token: jwt(4_102_444_800) } });
    const fetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) =>
      new Headers(init?.headers).get("authorization") === "Bearer sk-saved-key-0000000000"
        ? new Response(JSON.stringify({ value: "ek_key" }), { status: 200 })
        : new Response("{}", { status: 403 }),
    );
    vi.stubGlobal("fetch", fetch);
    const session = yield* openSymonLive(null, savedKey("sk-saved-key-0000000000"));
    expect(session).toMatchObject({ clientSecret: "ek_key", billing: "api-key" });
    expect(fetch).toHaveBeenCalledTimes(2);
  }),
);

it.effect("says so when this computer has neither", () =>
  Effect.gen(function* () {
    codexHome(undefined);
    const fetch = minted();
    const error = yield* openSymonLive(null, savedKey(null)).pipe(Effect.flip);
    expect(error.reason).toBe("no-account");
    expect(fetch).not.toHaveBeenCalled();
  }),
);

it.effect("gives the voice what the brain remembers, and nothing extra when there is none", () =>
  Effect.gen(function* () {
    codexHome(undefined);
    const fetch = minted();
    const instructions = () =>
      JSON.parse(String(fetch.mock.calls.at(-1)?.[1]?.body)).session.instructions as string;
    yield* openSymonLive(
      {
        facts: "- 2026-12-02 They drink oat milk lattes",
        calls: ["# Voice call\nQ: hi"],
        brief: "Trip: June 12 at noon",
      },
      savedKey("sk-saved-key-0000000000"),
    );
    expect(instructions()).toContain("What you know right now:\nTrip: June 12 at noon");
    expect(instructions()).toContain(
      "What you remember about them:\n- 2026-12-02 They drink oat milk lattes",
    );
    expect(instructions()).toContain(
      "Your latest calls with them, oldest first:\n\n# Voice call\nQ: hi",
    );
    yield* openSymonLive({ facts: "", calls: [] }, savedKey("sk-saved-key-0000000000"));
    expect(instructions()).not.toContain("remember about them");
  }),
);

it.effect(
  "puts the person's bots on the call with the ask_bot tool, and leaves it off without bots",
  () =>
    Effect.gen(function* () {
      codexHome(undefined);
      const fetch = minted();
      const session = () => JSON.parse(String(fetch.mock.calls.at(-1)?.[1]?.body)).session;
      yield* openSymonLive(null, savedKey("sk-saved-key-0000000000"), [
        { name: "Nova", handle: "nova", role: "Release helper" },
      ]);
      expect(session().instructions).toContain("- Nova (@nova): Release helper");
      expect(session().tools.map((tool: { name: string }) => tool.name)).toEqual([
        "ask_symon",
        "plan_notes",
        "oper8_threads",
        "oper8_canvas",
        "show_question",
        "ask_bot",
      ]);
      yield* openSymonLive(null, savedKey("sk-saved-key-0000000000"));
      expect(session().instructions).not.toContain("bots can join");
      expect(session().tools.map((tool: { name: string }) => tool.name)).toEqual([
        "ask_symon",
        "plan_notes",
        "oper8_threads",
        "oper8_canvas",
        "show_question",
      ]);
    }),
);

it("listens for the names in Symon's memory, most used first", () => {
  expect(
    namesToExpect({
      facts: "On Monday we wrote to Lisl at Crimson Lane. In December, Lisl answered.",
      calls: ["You: I'm asking about Twinleaf."],
    }),
  ).toEqual(["Symon", "oper8", "Lisl", "Crimson Lane", "Twinleaf"]);
});

it("gives a locked phone nothing of the owner's to talk about or act with", () => {
  const { system, tools, lines } = lockedCall([
    { role: "user", text: "What did the florist say?" },
    {
      role: "assistant",
      text: "Unlock your phone for that.",
      calls: [{ id: "1", name: "ask_symon", arguments: '{"request":"florist"}' }],
    },
    { role: "tool", id: "1", name: "ask_symon", text: "She wants $4,200" },
    { role: "user", text: `${SYMON_CALL_NOTE} The florist wants $4,200` },
  ]);
  expect(JSON.stringify(lines)).not.toContain("4,200");
  expect(lines.map(({ role }) => role)).toEqual(["user", "assistant", "user"]);
  const open = localCall(null, [], []);
  const names = (list: ReadonlyArray<{ readonly name: string }>) => list.map(({ name }) => name);
  expect(tools).toHaveLength(1);
  expect(names(open.tools)).not.toEqual(expect.arrayContaining(names(tools)));
  for (const name of names(open.tools)) expect(system).not.toContain(name);
});
