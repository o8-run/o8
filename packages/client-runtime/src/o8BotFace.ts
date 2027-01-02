import { type O8Bot, O8BotFace } from "@oper8/contracts/o8Bots";
import * as Schema from "effect/Schema";
import { msg } from "gt-i18n";

import type { O8BotPage } from "./state/o8BotPage.ts";

/** What a bot is up to, as its eyes tell it. */
export type O8BotMood = "ready" | "working" | "asking" | "paused";

/** One shape of a face, in one colour. A stroke of the same colour rounds its corners. */
export interface O8BotFaceBody {
  readonly d: string;
  readonly stroke: number;
}

interface FaceDrawing {
  readonly body: ReadonlyArray<O8BotFaceBody>;
  /** Where the middle between the eyes is, and how large they are. */
  readonly eyes: { readonly x: number; readonly y: number; readonly scale: number };
}

/** The faces are drawn on a square this wide. */
export const O8_BOT_FACE_SIZE = 64;

const DRAWINGS: Record<O8BotFace, FaceDrawing> = {
  lens: {
    body: [
      { d: "M29 14a15 15 0 1 0 0 30 15 15 0 0 0 0-30Z", stroke: 7 },
      { d: "M42.500 42.500 52 52Z", stroke: 9 },
    ],
    eyes: { x: 29, y: 29, scale: 1 },
  },
  bubble: {
    body: [
      {
        d: "M19 15h26a6 6 0 0 1 6 6v15a6 6 0 0 1-6 6H31l-9 8v-8h-3a6 6 0 0 1-6-6V21a6 6 0 0 1 6-6Z",
        stroke: 6,
      },
    ],
    eyes: { x: 32, y: 28.5, scale: 1 },
  },
  mail: {
    body: [
      { d: "M14.500 14.500h35L32 26.500Z", stroke: 6 },
      { d: "M12.500 24.500 32 38l19.500-13.500v24h-39Z", stroke: 6 },
    ],
    eyes: { x: 32, y: 43, scale: 0.72 },
  },
  shield: {
    body: [
      {
        d: "M32 11c5 4 10.500 5.600 16.500 5.800C50 34 45 46 32 53 19 46 14 34 15.500 16.800 21.500 16.600 27 15 32 11Z",
        stroke: 5,
      },
    ],
    eyes: { x: 32, y: 30, scale: 1 },
  },
  cube: {
    body: [{ d: "M32 10.500 50.500 21v22L32 53.500 13.500 43V21Z", stroke: 7 }],
    eyes: { x: 32, y: 32, scale: 1 },
  },
  tag: {
    body: [{ d: "M31 13h18.500v18.500L30.500 51 13 33.500Z", stroke: 7 }],
    eyes: { x: 31, y: 33, scale: 0.92 },
  },
  moon: {
    body: [{ d: "M35 11A21.500 21.500 0 1 0 53 42 21 21 0 0 1 35 11Z", stroke: 5 }],
    eyes: { x: 25, y: 36, scale: 0.82 },
  },
  sun: {
    body: [
      { d: "M32 18a14 14 0 1 0 0 28 14 14 0 0 0 0-28Z", stroke: 4 },
      {
        d: "M32 8.500v2M32 53.500v2M8.500 32h2M53.500 32h2M15.400 15.400l1.400 1.400M47.200 47.200l1.400 1.400M15.400 48.600l1.400-1.400M47.200 16.800l1.400-1.400",
        stroke: 6,
      },
    ],
    eyes: { x: 32, y: 32, scale: 0.92 },
  },
  heart: {
    body: [
      {
        d: "M32 51C19 42.500 12 35 12 26a10 10 0 0 1 20-3 10 10 0 0 1 20 3c0 9-7 16.500-20 25Z",
        stroke: 6,
      },
    ],
    eyes: { x: 32, y: 31, scale: 0.95 },
  },
  book: {
    body: [
      {
        d: "M11.500 16c7 0 13 .8 17.500 3.500V50C24.500 47.500 18.500 46.500 11.500 46.500Z",
        stroke: 5,
      },
      {
        d: "M52.500 16c-7 0-13 .8-17.500 3.500V50c4.500-2.500 10.500-3.500 17.500-3.500Z",
        stroke: 5,
      },
    ],
    eyes: { x: 32, y: 33, scale: 1.25 },
  },
  star: {
    body: [
      {
        d: "M32 11l6.500 13.500 14.500 2-10.500 10.300 2.600 14.700L32 44.500l-13.100 7 2.600-14.700L11 26.500l14.500-2Z",
        stroke: 7,
      },
    ],
    eyes: { x: 32, y: 33.5, scale: 0.88 },
  },
  cloud: {
    body: [
      {
        d: "M20 47a9.500 9.500 0 0 1-1.500-18.900A14 14 0 0 1 45.500 27 10 10 0 0 1 45 47Z",
        stroke: 6,
      },
    ],
    eyes: { x: 32, y: 36, scale: 0.98 },
  },
};

export const O8_BOT_FACE_NAMES = {
  lens: msg("Magnifying glass"),
  bubble: msg("Speech bubble"),
  mail: msg("Envelope"),
  shield: msg("Shield"),
  cube: msg("Cube"),
  tag: msg("Price tag"),
  moon: msg("Moon"),
  sun: msg("Sun"),
  heart: msg("Heart"),
  book: msg("Book"),
  star: msg("Star"),
  cloud: msg("Cloud"),
} satisfies Record<O8BotFace, string>;

export const o8BotFaceDrawing = (face: O8BotFace): FaceDrawing => DRAWINGS[face];

export interface O8BotEye {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const EYES: Record<O8BotMood, O8BotEye> = {
  ready: { x: 0, y: 0, width: 5.4, height: 9.6 },
  // Down at the work, a little to the side.
  working: { x: 2.4, y: 2, width: 5.4, height: 6.6 },
  asking: { x: 0, y: -1, width: 7.6, height: 11.4 },
  paused: { x: 0, y: 2, width: 7.6, height: 2.6 },
};

/** The left eye and the right one, by their top left corners. */
export function o8BotEyes(face: O8BotFace, mood: O8BotMood): readonly [O8BotEye, O8BotEye] {
  const { x, y, scale } = DRAWINGS[face].eyes;
  const eye = EYES[mood];
  const at = (side: -1 | 1): O8BotEye => ({
    x: x + scale * (side * 7.2 + eye.x - eye.width / 2),
    y: y + scale * (eye.y - eye.height / 2),
    width: scale * eye.width,
    height: scale * eye.height,
  });
  return [at(-1), at(1)];
}

const JOBS: ReadonlyArray<readonly [O8BotFace, RegExp]> = [
  ["lens", /\b(scout|search|find|research|look|discover|news|trend|track|watch|monitor)/i],
  ["mail", /\b(e-?mail|mail|inbox|newsletter|letter)/i],
  [
    "bubble",
    /\b(twitter|tweet|post|social|linkedin|brand|repl(y|ies)|chat|writ|copy|content|support|messag)/i,
  ],
  ["shield", /\b(secur|safe|guard|protect|review|audit|test|check|qa\b)/i],
  ["tag", /\b(shop|store|sale|sell|price|order|invoice|money|cash|budget|buy|deal|customer)/i],
  ["cube", /\b(release|build|ship|deploy|code|engineer|package|develop|bug|fix)/i],
  ["book", /\b(note|doc|book|read|stud|learn|histor|memor|knowledge|wiki)/i],
  ["heart", /\b(health|famil|home|fitness|care|friend)/i],
  ["moon", /\b(night|sleep|clean|tid(y|ies)|keep|backup)/i],
  ["sun", /\b(morning|dai?ly|day|calendar|schedul|plan|remind|brief)/i],
  ["cloud", /\b(server|cloud|weather|status|infra|ops\b)/i],
];

/** For a bot whose words say nothing about its job: shapes that promise nothing either. */
const PLAIN: ReadonlyArray<O8BotFace> = ["star", "cube", "cloud", "sun", "moon"];

const isFace = Schema.is(O8BotFace);

/** The face that goes with what a bot does, as its name and its one line say it. */
export function o8BotFaceForJob(bot: Pick<O8Bot, "id" | "name" | "about">): O8BotFace {
  for (const words of [bot.name, bot.about ?? ""]) {
    const job = JOBS.find(([, says]) => says.test(words));
    if (job) return job[0];
  }
  let sum = 0;
  for (const letter of bot.id) sum = (sum * 31 + (letter.codePointAt(0) ?? 0)) % 9973;
  return PLAIN[sum % PLAIN.length] ?? "star";
}

/** The face somebody picked, or null when its job picks. One from a newer version isn't known. */
export const o8BotPickedFace = ({ avatar }: Pick<O8Bot, "avatar">): O8BotFace | null =>
  isFace(avatar.face) ? avatar.face : null;

export const o8BotFace = (bot: Pick<O8Bot, "id" | "name" | "about" | "avatar">): O8BotFace =>
  o8BotPickedFace(bot) ?? o8BotFaceForJob(bot);

export function o8BotMood(
  page: Pick<O8BotPage, "needs" | "stuck" | "working" | "talking" | "schedule"> | null | undefined,
): O8BotMood {
  if (!page) return "ready";
  if (page.needs.length + page.stuck.length > 0) return "asking";
  if (page.working.length > 0 || page.talking) return "working";
  return page.schedule.length > 0 && page.schedule.every(({ enabled }) => !enabled)
    ? "paused"
    : "ready";
}
