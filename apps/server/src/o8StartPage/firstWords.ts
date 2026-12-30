const LONGEST = 180;
/** A sentence shorter than this ("Yes.", "Done.") says too little without the next one. */
const SHORTEST = 24;

const SENTENCE_END = /[.!?。！？]["”’)*]*(?=\s|$)/gu;
const CODE = /^\s*(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^\s*\1[^\n]*$|$(?![\s\S]))/gmu;
const NOT_WORDS = /^(?:[-*_=]{3,}|\|.*|<[^>]*>|:::.*)$/u;

/** A long path says less than the file it ends in. Web addresses stay whole. */
const FOLDERS = /(?<![\w/:])~?(?:\/[\w.@+-]+){2,}\/(?=[\w.@+-])/gu;

/** One line of Markdown as the words a reader sees. */
export const plain = (line: string) =>
  line
    .replace(/^\s*(?:>\s*|#{1,6}\s+|[-*+]\s+(?:\[[ x]\]\s+)?|\d+[.)]\s+)+/iu, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/gu, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/gu, "$1")
    .replace(/\*\*|__|~~|`/gu, "")
    .replace(FOLDERS, "")
    .replace(/\s+/gu, " ")
    .trim();

const cut = (line: string) => {
  let end = 0;
  for (const match of line.matchAll(SENTENCE_END)) {
    const next = match.index + match[0].length;
    if (next > LONGEST) break;
    end = next;
    if (end >= SHORTEST) break;
  }
  if (end >= SHORTEST || end === line.length) return line.slice(0, end);
  if (line.length <= LONGEST) return line;
  return `${line.slice(0, line.lastIndexOf(" ", LONGEST) + 1 || LONGEST).trimEnd()}…`;
};

/** The first sentence of a reply as plain text, which by the reply style is the result. */
export const firstWords = (reply: string): string | null => {
  let label: string | null = null;
  // The closing fence goes with its code, so no line of it is taken for a sentence.
  for (const line of reply.replace(CODE, "").split("\n")) {
    if (NOT_WORDS.test(line.trim())) continue;
    const words = cut(plain(line));
    if (words === "") continue;
    // "Result" or "What changed:" only announces the sentence under it.
    if (!/^\s*#/u.test(line) && !/[:：]$/u.test(words)) return words;
    label ??= words.replace(/[:：]$/u, "");
  }
  return label;
};
