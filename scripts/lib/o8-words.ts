/**
 * One word per thing in oper8's English: a chat, its Changes, a Web page, a card. Upstream says thread,
 * Diff, Browser and surface, and its source and catalog stay as they are, so copy added later
 * follows by itself. As the web app is bundled, en.json becomes the messages oper8 words differently,
 * and the app loads it as a translation (apps/web/src/i18n/initializeI18n.ts).
 */
type Message =
  | string
  | number
  | boolean
  | null
  | ReadonlyArray<Message>
  | { readonly [key: string]: Message };
type Catalog = Readonly<Record<string, Message>>;

/** Labels whose word would be wrong by rule, and lines that would say "chat" twice. */
const WHOLE: Readonly<Record<string, string>> = {
  Diff: "Changes",
  Diffs: "Changes",
  "Open diff": "Open changes",
  "Refresh diff": "Refresh changes",
  "Refreshing diff": "Refreshing changes",
  "Diff: Toggle": "Changes: Toggle",
  Browser: "Web page",
  "Diffs & pull requests": "Changes & pull requests",
  // The settings page about messages, which stands above the one about chats.
  Chat: "Messages",
  "Open browser": "Open a web page",
  "Open a surface": "Open in the side panel",
  "Add panel surface": "Add to the side panel",
  "Add panel surface (": "Add to the side panel (",
  "Open parent thread in this chat": "Open the parent chat here",
  "Ask before deleting a thread and its chat history.":
    "Ask before deleting a chat and its history.",
};

const WORDS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bchat threads\b/gi, "chats"],
  [/\bchat thread\b/gi, "chat"],
  [/\bTHREADS\b/g, "CHATS"],
  [/\bThreads\b/g, "Chats"],
  [/\bthreads\b/g, "chats"],
  [/\bThread\b/g, "Chat"],
  [/\bthread\b/g, "chat"],
];

/** Words the settings search looks through are never shown: both must find the setting. */
const SEARCH_WORDS = /^[a-z0-9]+(?: [a-z0-9]+){3,}$/;

function reword(text: string): string {
  const whole = WHOLE[text];
  if (whole !== undefined) return whole;
  if (SEARCH_WORDS.test(text)) return /\bthreads?\b/.test(text) ? `${text} chat` : text;
  return WORDS.reduce((words, [from, to]) => words.replace(from, to), text);
}

/** Only the words of a message change: a one-item list names a value, and an object's keys are its shape. */
function rewordMessage(message: Message): Message {
  if (typeof message === "string") return reword(message);
  if (Array.isArray(message)) {
    if (message.length === 1 && typeof message[0] === "string") return message;
    if (message[1] === "plural" || message[1] === "select") {
      return [message[0], message[1], rewordMessage(message[2])];
    }
    return message.map(rewordMessage);
  }
  if (message === null || typeof message !== "object") return message;
  return Object.fromEntries(
    Object.entries(message).map(([key, value]) => [
      key,
      key === "t" || key === "i" || key === "v" ? value : rewordMessage(value),
    ]),
  );
}

/** The messages oper8 words differently, under their original keys. */
function o8Words(english: Catalog): Catalog {
  return Object.fromEntries(
    Object.entries(english).flatMap(([key, message]) => {
      const reworded = rewordMessage(message);
      return JSON.stringify(reworded) === JSON.stringify(message) ? [] : [[key, reworded]];
    }),
  );
}

const CATALOG = /\/i18n\/translations\/([^/]+)\.json$/;

/** `webRoot` is the app whose catalogs these are. */
export function o8WordsPlugin(webRoot: string) {
  return {
    name: "o8:words",
    enforce: "pre" as const,
    transform(code: string, id: string) {
      if (!id.startsWith(webRoot) || CATALOG.exec(id)?.[1] !== "en") return null;
      return { code: JSON.stringify(o8Words(JSON.parse(code) as Catalog)), map: null };
    },
  };
}
