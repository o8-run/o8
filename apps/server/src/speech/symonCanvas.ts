import { ThreadId } from "@oper8/contracts/baseSchemas";
import type { O8CanvasAction, O8CanvasPane, O8CanvasResult } from "@oper8/contracts/o8Canvas";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export const CANVAS_TOOL = "oper8_canvas";

const KINDS = [
  "chat",
  "changes",
  "terminal",
  "files",
  "notes",
  "subagents",
  "page",
  "reviews",
  "symon",
  "photo",
  "video",
  "pull-request",
  "issue",
] as const;
const Thing = Schema.Struct({
  what: Schema.Literals(KINDS),
  name: Schema.optional(Schema.NullOr(Schema.String)),
});
type Thing = typeof Thing.Type;
const Setup = Schema.Struct({
  show: Schema.optional(Schema.Array(Thing).check(Schema.isMaxLength(8))),
  only: Schema.optional(Schema.Boolean),
  close: Schema.optional(Schema.Array(Thing).check(Schema.isMaxLength(24))),
  layout: Schema.optional(Schema.Literals(["tiled", "free"])),
  tidy: Schema.optional(Schema.Boolean),
  restore: Schema.optional(Schema.String),
  save: Schema.optional(Schema.String.check(Schema.isMaxLength(60))),
});
const decodeSetup = Schema.decodeUnknownEffect(Schema.fromJsonString(Setup));

const THINGS = {
  type: "array",
  items: {
    type: "object",
    properties: {
      what: { type: "string", enum: KINDS },
      name: {
        type: "string",
        description:
          "For a chat, a few words of its title. For changes, terminal, files, notes or subagents, the chat they belong to. Without it, the open chat. For a page, its web address.",
      },
    },
    required: ["what"],
  },
};

/** What Symon's voice is told it can do with the canvas. */
export const CANVAS_CALL_TOOL = {
  type: "function",
  name: CANVAS_TOOL,
  description:
    'Set up the canvas in their open oper8 window, fast and in one call: which chats, changes, terminals, web pages and cards are up side by side. "reviews" is every pull request waiting on them; "changes" is what a chat\'s agent changed. Everything named in show is opened, and what is up already stays. It returns what is on the canvas afterwards. With no arguments it only says what is there. Closing a card stops nothing. To undo, show what it held before.',
  parameters: {
    type: "object",
    properties: {
      show: {
        ...THINGS,
        description: "What to have up, most important first, usually two to four.",
      },
      only: {
        type: "boolean",
        description:
          "Put away everything that show does not name; with no show, everything but the open chat. Use it when they ask for a new setup or a clear canvas, not when they add one thing.",
      },
      close: { ...THINGS, description: "What to put away." },
      layout: {
        type: "string",
        enum: ["tiled", "free"],
        description: "tiled is edge to edge, free is loose cards. Only when they ask.",
      },
      tidy: { type: "boolean", description: "Line everything up evenly." },
      restore: { type: "string", description: "Bring back the layout they saved under this name." },
      save: { type: "string", description: "Keep the canvas as it is now under this name." },
    },
  },
};

export interface CanvasChat {
  readonly id: string;
  readonly title: string;
  readonly project: string;
}

const SPOKEN_TITLE = 80;
const FILLER = new Set(["the", "my", "a", "an", "our", "chat", "thread", "one", "about", "for"]);
const plain = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** The chat they most likely mean, from words that were heard. `chats` is newest first. */
export function findChat(chats: ReadonlyArray<CanvasChat>, name: string): CanvasChat | null {
  const wanted = plain(name);
  const words = wanted.split(" ").filter((word) => word && !FILLER.has(word));
  if (words.length === 0) return null;
  const tests: ReadonlyArray<(chat: CanvasChat) => boolean> = [
    ({ id }) => id === name.trim(),
    ({ title }) => plain(title) === wanted,
    ({ title }) => plain(title).includes(words.join(" ")),
    ({ title }) => words.every((word) => plain(title).includes(word)),
    ({ title, project }) => words.every((word) => plain(`${title} ${project}`).includes(word)),
  ];
  for (const test of tests) {
    const found = chats.find(test);
    if (found) return found;
  }
  return null;
}

const spoken = (title: string) =>
  title.length > SPOKEN_TITLE ? `${title.slice(0, SPOKEN_TITLE).trimEnd()}…` : title;

const OF_A_CHAT = ["changes", "terminal", "files", "notes", "subagents"] as const;
const isOfAChat = (what: Thing["what"]): what is (typeof OF_A_CHAT)[number] =>
  OF_A_CHAT.some((kind) => kind === what);
const pageUrl = (name: string) => {
  const url = /^[a-z]+:\/\//i.test(name) ? name : `https://${name}`;
  return /^https?:\/\/[^\s/]+/i.test(url) && URL.canParse(url) ? url : null;
};

/**
 * Carries out one spoken setup as the many small moves the window takes, and says what is up
 * afterwards. What could not be done is told along with it, so the rest still happens.
 */
export const setUpCanvas = Effect.fn("symonCanvas.setUp")(function* (
  args: string,
  chats: ReadonlyArray<CanvasChat>,
  run: (asker: ThreadId | null, action: O8CanvasAction) => Effect.Effect<O8CanvasResult>,
) {
  const setup = yield* decodeSetup(args || "{}").pipe(Effect.orElseSucceed(() => null));
  if (setup === null) return { ok: false, text: "The canvas did not understand that request." };
  let now = yield* run(null, { _tag: "list" });
  if (now.error !== null) return { ok: false, text: now.error };

  const problems: Array<string> = [];
  const wasUp = now.panes;
  const attempt = Effect.fnUntraced(function* (
    action: O8CanvasAction,
    asker: ThreadId | null = null,
  ) {
    now = yield* run(asker, action);
    if (now.error !== null && !problems.includes(now.error)) problems.push(now.error);
  });
  // Changing the open chat can replace the window's canvas, so the list counts, not that answer.
  const openChat = Effect.fnUntraced(function* (threadId: string) {
    yield* run(null, { _tag: "goTo", threadId: ThreadId.make(threadId) });
    now = yield* run(null, { _tag: "list" });
  });

  /** A thing with the chat it names looked up; null, and a problem noted, when there is none. */
  const resolve = (thing: Thing) => {
    const name = thing.name?.trim() ?? "";
    if (!name || !(thing.what === "chat" || isOfAChat(thing.what)))
      return { ...thing, name, chat: null };
    const chat = findChat(chats, name);
    if (chat) return { ...thing, name, chat };
    const newest = chats.slice(0, 5).map(({ title }) => `"${spoken(title)}"`);
    problems.push(`No open chat matches "${name}". The newest are ${newest.join(", ") || "none"}.`);
    return null;
  };
  type Resolved = NonNullable<ReturnType<typeof resolve>>;
  const isShownBy = (pane: O8CanvasPane, { what, name, chat }: Resolved) => {
    if (what === "chat")
      return chat ? pane.kind === "thread" && pane.threadId === chat.id : pane.pane === "main";
    if (what === "page")
      return (
        pane.kind === "web" &&
        plain(`${pane.name ?? ""} ${pane.url ?? ""}`).includes(plain(name.replace(/^https?:/i, "")))
      );
    if (pane.kind !== what) return false;
    if (isOfAChat(what)) {
      const main = now.panes.find(({ pane: id }) => id === "main");
      return pane.threadId === (chat?.id ?? main?.threadId);
    }
    return !name || plain(pane.name ?? "").includes(plain(name));
  };

  if (setup.restore) yield* attempt({ _tag: "restore", name: setup.restore });
  if (setup.layout) yield* attempt({ _tag: "arrange", layout: setup.layout });
  const show = (setup.show ?? []).flatMap((thing) => resolve(thing) ?? []);
  const close = (setup.close ?? []).flatMap((thing) => resolve(thing) ?? []);

  // The first chat they name takes the middle from an empty one, or from what it replaces.
  const lead = show.find(({ what }) => what === "chat")?.chat;
  const main = now.panes.find(({ pane }) => pane === "main");
  if (lead && main?.threadId !== lead.id && (setup.only || main?.threadId === undefined))
    yield* openChat(lead.id);

  const isClosing = (pane: O8CanvasPane) =>
    close.some((thing) =>
      thing.name || thing.what === "chat" ? isShownBy(pane, thing) : pane.kind === thing.what,
    );
  // Clearing all but what was not found would only empty the canvas.
  const clears = setup.only && (show.length > 0 || !setup.show?.length);
  for (const pane of now.panes) {
    if (pane.pane === "main") continue;
    if (isClosing(pane) || (clears && !show.some((thing) => isShownBy(pane, thing))))
      yield* attempt({ _tag: "close", pane: pane.pane });
  }
  const open = now.panes.find(({ pane }) => pane === "main");
  if (open && isClosing(open)) {
    const next = now.panes.find((pane) => pane.kind === "thread" && pane.pane !== "main");
    if (now.layout === "free") yield* attempt({ _tag: "close", pane: open.pane });
    else if (next?.threadId === undefined)
      problems.push("The open chat stays: there is no other chat up to take its place.");
    else {
      yield* openChat(next.threadId);
      const left = now.panes.find(
        ({ pane, kind, threadId }) =>
          pane !== "main" && kind === "thread" && threadId === open.threadId,
      );
      if (left) yield* attempt({ _tag: "close", pane: left.pane });
    }
  }

  const taken = new Set<string>();
  for (const thing of show) {
    const { what, name, chat } = thing;
    // Asked for twice, a terminal is two terminals.
    const there = now.panes.find(
      (pane) => isShownBy(pane, thing) && !(what === "terminal" && taken.has(pane.pane)),
    );
    const before = new Set(now.panes.map(({ pane }) => pane));
    const owner = what === "chat" ? undefined : now.panes.find((p) => p.threadId === chat?.id);
    const beside = chat && owner?.kind === "thread" ? { beside: owner.pane } : {};
    if (there) yield* attempt({ _tag: "open", shown: { _tag: "pane", pane: there.pane } });
    else if (what === "chat" && chat)
      yield* attempt({
        _tag: "open",
        shown: { _tag: "thread", threadId: ThreadId.make(chat.id) },
      });
    else if (what === "reviews" || what === "symon")
      yield* attempt({ _tag: "open", shown: { _tag: "tool", tool: what } });
    else if (isOfAChat(what))
      yield* attempt(
        { _tag: "open", shown: { _tag: "tool", tool: what }, ...beside },
        chat && ThreadId.make(chat.id),
      );
    else if (what === "page") {
      const url = pageUrl(name);
      if (url) yield* attempt({ _tag: "open", shown: { _tag: "web", url } });
      else problems.push("A page needs its web address.");
    } else problems.push(`A ${what} can't be opened from here; ask_symon can open one.`);
    for (const { pane } of there ? [there] : now.panes)
      if (there || !before.has(pane)) taken.add(pane);
  }
  if (setup.tidy || clears) yield* attempt({ _tag: "tidy" });
  if (setup.save) yield* attempt({ _tag: "save", name: setup.save });

  now = yield* run(null, { _tag: "list" });
  const titleOf = (id: string | undefined) => chats.find((chat) => chat.id === id)?.title;
  const describe = (pane: O8CanvasPane) => {
    const title = titleOf(pane.threadId);
    if (pane.kind === "thread")
      return pane.threadId === undefined
        ? "an empty new chat"
        : `the chat "${spoken(title ?? "untitled")}"`;
    if (pane.kind === "web") return `the page ${pane.name || pane.url || "that is loading"}`;
    if (pane.kind === "symon") return "you, Symon";
    if (pane.kind === "reviews") return "the reviews";
    if (pane.name) return `the ${pane.kind} ${pane.name}`;
    return title === undefined ? pane.kind : `${pane.kind} of "${spoken(title)}"`;
  };
  const read = (panes: ReadonlyArray<O8CanvasPane>) =>
    panes
      .toSorted((a, b) => a.x - b.x || a.y - b.y)
      .map(describe)
      .join("; ") || "nothing";
  const isUp = new Set(now.panes.map(describe));
  return {
    ok: problems.length === 0,
    text: [
      ...problems,
      `On their canvas now, ${now.layout === "tiled" ? "side by side" : "as loose cards"}, left to right: ${read(now.panes)}.`,
      // So "put it back" can be answered.
      ...(wasUp.some((pane) => !isUp.has(describe(pane)))
        ? [`Before this it held: ${read(wasUp)}.`]
        : []),
      ...(now.saved.length > 0 ? [`Saved layouts: ${now.saved.join(", ")}.`] : []),
    ].join("\n"),
  };
});
