import { FIX_CHAT_PREFIX } from "../o8CustomerReports/reportRules.ts";

/**
 * Prompts the app sends as the person quote what others wrote: an agent's card, another chat, a
 * customer. Each kind has its own message id, and only a bot's prompt also holds the person's words.
 */
const APP_WROTE = /^message:o8-(?:ask|brief):/u;
const TO_A_BOT = [
  {
    id: /^o8-bot-mention-/u,
    // The last one, since the chat quoted above it can hold a line that reads the same.
    said: /^[\s\S]*\n\nUser's request for @\S+:\n([\s\S]*)\n\n<\/cross_chat_mention>$/u,
  },
  { id: /^o8-bot-call-/u, said: /\nRequest: ([\s\S]*)\n<\/voice_call>$/u },
] as const;
const TAPPED_ON_AN_ASK = /^\*\*.*\*\*\s+(?:Allow this once|Not now)$/u;

/** What the person wrote themselves in a message sent in their name, or null for none of it. */
export const personSaid = (message: {
  readonly id: string;
  readonly text: string;
}): string | null => {
  const { id, text } = message;
  if (APP_WROTE.test(id) || id.startsWith(FIX_CHAT_PREFIX)) return null;
  const bot = TO_A_BOT.find((kind) => kind.id.test(id));
  if (bot !== undefined) return bot.said.exec(text)?.[1] ?? null;
  return TAPPED_ON_AN_ASK.test(text.trim()) ? null : text;
};
