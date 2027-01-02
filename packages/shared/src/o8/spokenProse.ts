/**
 * How oper8's read aloud says prose: money, addresses, files, long ids and abbreviations in words a
 * listener follows. `readAloud.ts` calls in here.
 */

/** Spoken text with the markdown offset of each character, or `ADDED` for one that has none. */
type Run = { text: string; sources: number[] };
const ADDED = -1;

type SpeechTextRule = {
  readonly pattern: RegExp;
  readonly format: (match: RegExpExecArray) => string;
  /** A match the markdown reader already says (links, absolute paths), so plain text only. */
  readonly plainOnly?: (match: RegExpExecArray) => boolean;
};

/** A file said the way the reply's chips say it: its name, then its line or lines. */
const spokenFileName = (name: string, line?: string, endLine?: string) =>
  line === undefined
    ? name
    : endLine === undefined
      ? `${name} line ${line}`
      : `${name} lines ${line} to ${endLine}`;

const SCALE_WORDS: Readonly<Record<string, string>> = {
  k: "thousand",
  m: "million",
  b: "billion",
  t: "trillion",
};

const UNIT_PHRASES: Readonly<Record<string, string>> = {
  head: "a head",
  person: "a person",
  mo: "a month",
  month: "a month",
  yr: "a year",
  year: "a year",
  hr: "an hour",
  hour: "an hour",
  day: "a day",
  wk: "a week",
  week: "a week",
};

function pluralUnit(rawCount: string, singular: string, plural: string): string {
  return Number(rawCount) === 1 ? `${rawCount} ${singular}` : `${rawCount} ${plural}`;
}

function formatDollarAmount(
  approx: string | undefined,
  whole: string,
  frac: string | undefined,
  unit: string | undefined,
): string {
  const prefix = approx ? "about " : "";
  const suffix = unit ? ` ${UNIT_PHRASES[unit.toLowerCase()] ?? unit}` : "";
  const wholeVal = Number(whole.replaceAll(",", ""));
  let body: string;
  if (frac === undefined) {
    body = `${whole} ${wholeVal === 1 ? "dollar" : "dollars"}`;
  } else if (frac.length === 2) {
    const centsVal = Number(frac);
    if (wholeVal === 0 && centsVal > 0) {
      body = `${centsVal} ${centsVal === 1 ? "cent" : "cents"}`;
    } else if (centsVal === 0) {
      body = `${whole} ${wholeVal === 1 ? "dollar" : "dollars"}`;
    } else {
      body = `${whole} ${wholeVal === 1 ? "dollar" : "dollars"} and ${centsVal} ${centsVal === 1 ? "cent" : "cents"}`;
    }
  } else {
    body = `${whole}.${frac} ${wholeVal === 1 ? "dollar" : "dollars"}`;
  }
  return `${prefix}${body}${suffix}`;
}

// Ordered by priority when multiple rules start at the same character offset.
const PROSE_SPEECH_RULES: ReadonlyArray<SpeechTextRule> = [
  // Full URLs -> domain only.
  {
    pattern:
      /\bhttps?:\/\/(?:[^@/?#\s]*@)?(?:www\.)?(\[[0-9a-f.:]+\]|[a-z0-9-]+(?:\.[a-z0-9-]+)*)(?::\d*)?(?:\/[^\s)]*[^\s).,;:!?])?/gi,
    format: (match) => match[1]!.toLowerCase(),
    plainOnly: () => true,
  },
  // Bare domain URLs with www. or a path -> domain only.
  {
    pattern:
      /(?<![/\w@.])(?:www\.([a-z0-9-]+(?:\.[a-z0-9-]+)+)(?:\/[^\s)]*[^\s).,;:!?])?|([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.(?:com|org|net|io|ai|co|dev|app|run|gg|gov|edu|xyz|me|tv|us|uk))\/[^\s)]*[^\s).,;:!?])/gi,
    format: (match) => (match[1] ?? match[2]!).toLowerCase(),
  },
  // File paths in prose -> the file's name and lines, without its folders.
  {
    pattern:
      /(?<![:\w/\\])(?:~|(?:\.\.?|[A-Za-z0-9_.-]+))?(?:\/[A-Za-z0-9_.-]+)*\/([A-Za-z0-9_.-]+\.[A-Za-z]{1,8})(?::(\d+)(?::\d+|-(\d+))?)?(?:#L(\d+)(?:-L?(\d+))?)?\b/g,
    format: (match) =>
      spokenFileName(match[1]!, match[2] ?? match[4], match[2] ? match[3] : match[5]),
    plainOnly: (match) => /^[~/]/.test(match[0]),
  },
  {
    pattern:
      /(?<![/\\])\b([A-Za-z0-9_.-]+\.(?:ts|tsx|js|jsx|mjs|cjs|py|rs|go|md|json|yaml|yml|css|scss|html|sh|sql|toml|swift|kt|java|c|cpp|h|hpp|txt|log|plist)):(\d+)(?::\d+|-(\d+))?\b/g,
    format: (match) => spokenFileName(match[1]!, match[2], match[3]),
  },
  // Dollar ranges: "$71 to $83", "$71-$83".
  {
    pattern:
      /(~)?\$(\d{1,3}(?:,\d{3})*(?:\.\d+)?|\d+(?:\.\d+)?)\s*(?:to|–|—|-)\s*\$(\d{1,3}(?:,\d{3})*(?:\.\d+)?|\d+(?:\.\d+)?)(?:\/(head|person|month|mo|year|yr|hour|hr|day|week|wk)\b)?(?![A-Za-z0-9_])/gi,
    format: (match) => {
      const prefix = match[1] ? "about " : "";
      const suffix = match[4] ? ` ${UNIT_PHRASES[match[4].toLowerCase()] ?? match[4]}` : "";
      return `${prefix}${match[2]} to ${match[3]} dollars${suffix}`;
    },
  },
  // Shorthand dollar amounts: "$50k", "$1.5M", "~$2B".
  {
    pattern: /(~)?\$(\d{1,3}(?:,\d{3})*(?:\.\d+)?|\d+(?:\.\d+)?)\s*([kKmMbBtT])\b/g,
    format: (match) =>
      `${match[1] ? "about " : ""}${match[2]} ${SCALE_WORDS[match[3]!.toLowerCase()] ?? match[3]} dollars`,
  },
  // Single dollar amounts: "$2,500", "$55", "$0.95", "$3.50", "$55/head", "~$55".
  {
    pattern:
      /(~)?\$(\d{1,3}(?:,\d{3})*|\d+)(?:\.(\d+))?(?:\/(head|person|month|mo|year|yr|hour|hr|day|week|wk)\b)?(?![A-Za-z0-9_])/gi,
    format: (match) => formatDollarAmount(match[1], match[2]!, match[3], match[4]),
  },
  // UUIDs -> omitted.
  {
    pattern: /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi,
    format: () => "",
  },
  // Hex hashes / commit SHAs (7-64 chars with both digits and a-f) -> omitted.
  {
    pattern: /\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,64}\b/gi,
    format: () => "",
  },
  // Long unformatted digit IDs (7+ digits without commas or decimals) -> omitted.
  {
    pattern: /(?<![,\d.$])\b\d{7,}\b(?![,\d])/g,
    format: () => "",
  },
  // Approximate tilde before a number: "~45" -> "about 45".
  {
    pattern: /~(?=\d)/g,
    format: () => "about ",
  },
  // Multipliers: "1.25×", "2x".
  {
    pattern: /\b(\d+(?:\.\d+)?)\s*(?:x\b|×(?![\p{L}\p{N}]))/giu,
    format: (match) => `${match[1]} times`,
  },
  // Common abbreviations and units.
  {
    pattern: /\be\.g\.,?(?=\s|$)/gi,
    format: () => "for example,",
  },
  {
    pattern: /\bi\.e\.,?(?=\s|$)/gi,
    format: () => "that is,",
  },
  {
    pattern: /\bvs\.?(?=\s|$)/gi,
    format: () => "versus",
  },
  {
    pattern: /\bapprox(?:\.(?=\s|$)|(?=\s*(?:\d|\$)))/gi,
    format: () => "approximately",
  },
  {
    pattern: /\betc\.(?=\s|$)/gi,
    format: () => "et cetera",
  },
  {
    pattern: /\bw\/o\b/gi,
    format: () => "without",
  },
  {
    pattern: /(?<=\s|^)w\/(?=\s)/gi,
    format: () => "with",
  },
  {
    pattern: /\b(\d+)\s*pcs\b/gi,
    format: (match) => `${match[1]} pieces`,
  },
  {
    pattern: /\bpcs\b/gi,
    format: () => "pieces",
  },
  {
    pattern: /\bqty\.?(?=\s|:|$)/gi,
    format: () => "quantity",
  },
  {
    pattern: /\b(\d+(?:\.\d+)?)\s*(hrs?|mins?|secs?|lbs?|oz)\b/gi,
    format: (match) => {
      const unit = match[2]!.toLowerCase();
      if (unit.startsWith("hr")) return pluralUnit(match[1]!, "hour", "hours");
      if (unit.startsWith("min")) return pluralUnit(match[1]!, "minute", "minutes");
      if (unit.startsWith("sec")) return pluralUnit(match[1]!, "second", "seconds");
      if (unit.startsWith("lb")) return pluralUnit(match[1]!, "pound", "pounds");
      return pluralUnit(match[1]!, "ounce", "ounces");
    },
  },
  {
    pattern: /\bsq\.?\s*ft\.?(?=\s|$|,)/gi,
    format: () => "square feet",
  },
];

function nextProseSpeechMatch(text: string, from: number, plain: boolean) {
  let best:
    | { readonly index: number; readonly match: RegExpExecArray; readonly rule: SpeechTextRule }
    | undefined;
  for (const rule of PROSE_SPEECH_RULES) {
    const flags = rule.pattern.flags.includes("g") ? rule.pattern.flags : `${rule.pattern.flags}g`;
    const re = new RegExp(rule.pattern.source, flags);
    re.lastIndex = from;
    let match = re.exec(text);
    while (match && !plain && rule.plainOnly?.(match)) match = re.exec(text);
    if (!match || match[0].length === 0) continue;
    if (!best || match.index < best.index) {
      best = { index: match.index, match, rule };
    }
  }
  return best;
}

/** Rewrites `run` for speech, noting in `rewritten` the markdown ranges said in other words. */
export function sayAsProse(
  run: Run,
  rewritten: Array<{ start: number; end: number }>,
  plain = false,
): Run {
  let text = "";
  const sources: number[] = [];
  const keep = (start: number, end?: number) => {
    text += run.text.slice(start, end);
    for (const source of run.sources.slice(start, end)) sources.push(source);
  };
  let from = 0;
  while (from < run.text.length) {
    const hit = nextProseSpeechMatch(run.text, from, plain);
    if (!hit) break;
    const end = hit.index + hit.match[0].length;
    const said = hit.rule.format(hit.match);
    keep(from, hit.index);
    const replaced = run.sources.slice(hit.index, end);
    const shown = replaced.filter((source) => source !== ADDED);
    if (shown.length) rewritten.push({ start: Math.min(...shown), end: Math.max(...shown) + 1 });
    if (said.length > 0) {
      text += ` ${said} `;
      sources.push(
        ADDED,
        ...Array.from(
          said,
          (_, index) => replaced[Math.floor((index * replaced.length) / said.length)] ?? ADDED,
        ),
        ADDED,
      );
    }
    from = end;
  }
  if (from === 0) return run;
  keep(from);
  return { text, sources };
}

/** Normalizes raw text for natural speech output (used directly by local Kokoro voices). */
export function normalizeSpokenText(text: string): string {
  return sayAsProse({ text, sources: Array.from(text, () => ADDED) }, [], true)
    .text.replace(/[ \t]{2,}/g, " ")
    .replace(/([([{])[ \t]+/g, "$1")
    .replace(/[ \t]+([,.;:!?)\]}])/g, "$1")
    .replace(/\n[ \t]+/g, "\n")
    .trim();
}

const CHART_LANGUAGES =
  /^(?:mermaid|chart|charts|chartjs|vega|vega-lite|plot|plotly|graph|dot|graphviz|plantuml|svg|diagram)$/i;

/** Whether a code fence draws a chart or diagram, whose source says nothing to a listener. */
export const isChartLanguage = (language: string | null | undefined) =>
  CHART_LANGUAGES.test(language ?? "");
