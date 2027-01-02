import {
  flattenThemeColor,
  rgbChannels,
  srgbToOklab,
  themeAccentWithContrast,
  themeColorContrastRatio,
} from "../mobileTheme.ts";

const ON_LIGHT = ["#ff14b4", "#9b4dff", "#ff6a00"];
const ON_DARK = ["#ffd400", "#b4ff1a", "#1ae5ff", "#ff5cb3", "#ff9a2e"];

export interface PopTheme {
  /** What the words lie on, the page first. */
  readonly surfaces: readonly [string, ...string[]];
  /** Colours that are everywhere already: text, quiet text, the accent. */
  readonly usual: ReadonlyArray<string>;
  /** Keeps its meaning, so the loud colour stays well away from it. */
  readonly danger: string;
}

export interface PopColors {
  readonly pop: string;
  /** The light that runs over words in `pop`. */
  readonly glow: string;
}

const channelsOf = (color: string) => rgbChannels(color) ?? [0, 0, 0];

function distance(first: string, second: string): number {
  const [l1, a1, b1] = srgbToOklab(channelsOf(first));
  const [l2, a2, b2] = srgbToOklab(channelsOf(second));
  return Math.hypot(l1 - l2, a1 - a2, b1 - b2);
}

function mix(from: string, to: string, amount: number): string {
  const target = channelsOf(to);
  return `#${channelsOf(from)
    .map((channel, index) => Math.round(channel + (target[index]! - channel) * amount))
    .map((channel) => channel.toString(16).padStart(2, "0"))
    .join("")}`;
}

/**
 * The loudest readable colour a theme does not use yet. Only for what must never be missed, such as
 * a chat that is compacting: used in a second place, neither stands out.
 */
export function popColors(theme: PopTheme): PopColors {
  const page = flattenThemeColor(theme.surfaces[0], "#ffffff");
  const flat = (color: string) => flattenThemeColor(color, page);
  const surfaces = theme.surfaces.map(flat);
  const usual = [page, ...theme.usual.map(flat)];
  const danger = flat(theme.danger);
  const dark = themeColorContrastRatio(page, "#ffffff") > themeColorContrastRatio(page, "#000000");
  let pop = "";
  let best = -1;
  for (const vivid of dark ? ON_DARK : ON_LIGHT) {
    const color = themeAccentWithContrast(vivid, surfaces);
    const score = Math.min(
      ...usual.map((other) => distance(color, other)),
      2 * distance(color, danger),
    );
    if (score > best) [pop, best] = [color, score];
  }
  return { pop, glow: dark ? mix(pop, "#ffffff", 0.7) : mix(pop, page, 0.5) };
}

/** Splits "Context compacted 300K → 68.1K tokens" where the smaller number begins. */
export function splitAtArrow(label: string): readonly [before: string, after: string] {
  const arrow = label.indexOf("→");
  if (arrow < 0) return [label, ""];
  const start = label.slice(0, arrow).trimEnd().length;
  return [label.slice(0, start), label.slice(start)];
}
