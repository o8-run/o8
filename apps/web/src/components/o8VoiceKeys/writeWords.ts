import { resolveTranscriptCommit } from "@oper8/client-runtime/voice-input";
import type { O8VoiceKeysBridge } from "@oper8/contracts/o8VoiceKeys";

/** A focused checkbox is an input too, and would swallow the words. */
const TEXT_FIELD = [
  "textarea:not([readonly])",
  "input:not([readonly]):is(:not([type]),[type=text],[type=search],[type=email],[type=url],[type=tel],[type=number],[type=password])",
  '[contenteditable="true"]',
  '[contenteditable="plaintext-only"]',
].join(",");
const COMPOSER = '[data-chat-composer-form="true"] [contenteditable="true"]';

/** What stands on either side of the cursor. */
function around(field: Element): { readonly before: string; readonly after: string } {
  if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) {
    const { value, selectionStart, selectionEnd } = field;
    const start = selectionStart ?? value.length;
    return { before: value.slice(0, start), after: value.slice(selectionEnd ?? start) };
  }
  const range = getSelection()?.rangeCount ? getSelection()?.getRangeAt(0) : undefined;
  const textOf = (node: Node | undefined) => (node instanceof Text ? node.data : "");
  return {
    before: textOf(range?.startContainer).slice(0, range?.startOffset),
    after: textOf(range?.endContainer).slice(range?.endOffset),
  };
}

/** The recogniser starts a sentence with a small letter now and then. A name such as oper8 keeps its own. */
const asSentence = (words: string) =>
  /[.?!…]$/.test(words)
    ? words.replace(/^\p{Ll}(?=[\p{Ll}'’]*[\s,.?!…])/u, (letter) => letter.toLocaleUpperCase())
    : words;
const STARTS_SENTENCE = /(?:^|[.?!…:\n])\s*$/;

/** The words with the spaces they need between what stands there already. */
function spaced(words: string, { before, after }: ReturnType<typeof around>) {
  const at = before.length;
  const draft = {
    ownerKey: "",
    text: before + after,
    selection: { start: at, end: at },
  };
  const fitted = resolveTranscriptCommit(draft, draft, words, "auto");
  return fitted.kind === "commit"
    ? fitted.text.slice(at, fitted.text.length - after.length)
    : words;
}

/**
 * Writes where the keyboard is, in any app. In this one, a page without a field in use means the
 * message box. False when the words are only on the clipboard.
 */
export async function writeWords(bridge: O8VoiceKeysBridge, words: string): Promise<boolean> {
  const field = document.activeElement;
  if (!document.hasFocus() || field?.matches("webview, iframe"))
    return bridge.write(asSentence(words));
  const target = field?.matches(TEXT_FIELD) ? field : document.querySelector<HTMLElement>(COMPOSER);
  if (!target) {
    await navigator.clipboard.writeText(asSentence(words));
    return false;
  }
  if (target !== field && target instanceof HTMLElement) target.focus();
  const place = around(target);
  const said = STARTS_SENTENCE.test(place.before) ? asSentence(words) : words;
  return bridge.write(spaced(said, place));
}
