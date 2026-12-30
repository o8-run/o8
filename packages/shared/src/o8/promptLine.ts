import { assistantCitationsToPlainText, splitsSurrogatePair } from "../assistantCitations.ts";
import {
  replaceComposerContextReferences,
  stripAttachmentOnlyBootstrapPrompt,
} from "../composerContextReferences.ts";

const LONGEST = 140;

/** A sent message as one short line of plain words. Empty when it held only files. */
export function promptLine(text: string): string {
  const line = replaceComposerContextReferences(
    assistantCitationsToPlainText(stripAttachmentOnlyBootstrapPrompt(text)),
    (reference) => ` ${reference.label} `,
  )
    .replace(/!?\[([^\]\n]*)\]\([^)\s]+\)/g, "$1")
    .replace(/^[ \t]*(?:#{1,6}|>|[-*+]|```\w*)(?:[ \t]+|$)/gm, "")
    .replace(/\*\*|`/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (line.length <= LONGEST) return line;
  return `${line.slice(0, splitsSurrogatePair(line, LONGEST) ? LONGEST - 1 : LONGEST).trimEnd()}…`;
}
