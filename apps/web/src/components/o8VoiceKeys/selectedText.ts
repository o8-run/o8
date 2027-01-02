/** Shorter lines than this are lines somebody wrote, not text broken to fit a width. */
const WRAPPED_FROM = 45;
const SENTENCE_END = /[.!?:;…]["'”’)\]]*$/;
const LIST_ITEM = /^(?:[-*•–]|\d+[.)])\s/;

/**
 * Selected text with a blank line between its paragraphs. Mail, PDFs and terminals also break a
 * line where it got too long, and the voice would stop there in the middle of a sentence.
 */
export function paragraphsOf(selected: string): string {
  const lines = selected.split(/\r\n|[\n\r\u2028\u2029]/).map((line) => line.trim());
  const widest = Math.max(...lines.map((line) => line.length));
  let text = "";
  lines.forEach((line, index) => {
    if (!line) return;
    const before = lines[index - 1];
    const goesOn =
      before &&
      widest >= WRAPPED_FROM &&
      before.length > widest * 0.6 &&
      !SENTENCE_END.test(before) &&
      !LIST_ITEM.test(line);
    text += text ? (goesOn ? " " : "\n\n") + line : line;
  });
  return text;
}
