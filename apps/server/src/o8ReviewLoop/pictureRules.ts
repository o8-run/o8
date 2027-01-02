/**
 * Which changes can be seen on a web page, what the reviewer is asked for to show one, and the
 * answer it gives. Pure, so each rule is tested without a provider.
 */
import type { O8ReviewLoop } from "@oper8/contracts/o8ReviewLoop";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { isTest } from "./heldAreas.ts";
import { pullRequestLine, REVIEWER_THREAD_PREFIX, slugOf } from "./reviewLoopRules.ts";

const PAGE_FILE =
  /\.(?:tsx|jsx|vue|svelte|astro|mdx|html?|css|scss|sass|less|styl|pcss|hbs|ejs|erb|haml|slim|pug|liquid|njk|twig|jinja2?|cshtml|razor|heex|blade\.php)$/i;
/** Phone apps need a simulator, not a browser. */
const PHONE_APP =
  /^(?:(?:apps|packages|clients)\/)?(?:[\w-]+-)?(?:mobile|native|ios|android)(?:-[\w-]+)?\/|\.(?:native|ios|android)\.[jt]sx$/i;
const NOT_ON_A_PAGE = /\.(?:stories|story|fixture|mock)\.[jt]sx$/i;

/** Whether a change to this file can look different in a browser. */
export const isOnAPage = (path: string) =>
  PAGE_FILE.test(path) && !PHONE_APP.test(path) && !NOT_ON_A_PAGE.test(path) && !isTest(path);

/** A new key for each try, since a try that was cut off cannot be handed in any more. */
export const picturesTurnKeyOf = (loopId: string, startedAt: string) =>
  `${REVIEWER_THREAD_PREFIX}${slugOf(loopId)}:pictures:${startedAt}`;

export const PICTURES_OUTPUT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["pictures", "note"],
  properties: {
    pictures: {
      type: "array",
      maxItems: 3,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["shows"],
        properties: {
          shows: { type: "string" },
          before: { type: "string" },
          after: { type: "string" },
        },
      },
    },
    note: { type: "string" },
  },
} as const;

const PicturesOutput = Schema.Struct({
  pictures: Schema.Array(
    Schema.Struct({
      shows: Schema.String,
      before: Schema.optional(Schema.String),
      after: Schema.optional(Schema.String),
    }),
  ),
  note: Schema.String,
});
export type HandedInPicture = (typeof PicturesOutput.Type)["pictures"][number];
const readPicturesOutput = Schema.decodeUnknownOption(PicturesOutput);

export const decodePicturesOutput = (value: unknown) =>
  readPicturesOutput(value).pipe(
    Option.map(({ pictures, note }) => ({ pictures, note: note.trim() || null })),
    Option.getOrNull,
  );

const MAX_FILES_NAMED = 40;

/** Where the two sides of the change are checked out, and where its pictures go. */
export interface PictureFolders {
  readonly before: string;
  readonly after: string;
  readonly shots: string;
}

export const picturesPrompt = (
  loop: O8ReviewLoop,
  files: ReadonlyArray<string>,
  folders: PictureFolders,
  workspaceRoot: string,
): string => {
  const more = files.length - MAX_FILES_NAMED;
  const named = files.slice(0, MAX_FILES_NAMED).map((file) => `- ${file}`);
  return [
    `Your review of ${pullRequestLine(loop)} passed, and its owner now decides whether it merges. They read results, not code, so show them what it looks like before and after.`,
    `These files can change what a person sees:\n${[...named, ...(more > 0 ? [`- and ${more} more`] : [])].join("\n")}`,
    `The project is checked out twice for this, and both copies are thrown away after:\n- before: ${folders.before}\n- after: ${folders.after}\nHere you may install, run and edit. Everything else stays as you found it: do not change ${workspaceRoot}, commit, push, or touch the pull request.`,
    `Settings that Git does not hold, such as .env files, are in ${workspaceRoot}. They can hold keys to live services, so do not copy those files: start the app with made-up values and made-up data. Use a real value only when the page cannot be drawn without it and it can neither change anything nor cost money.`,
    "Use a headless browser, so that no window opens on the owner's screen, and ports nothing else uses. Never use live customer data, never change anything in a live service, and never send, buy or pay for anything.",
    "Make one to three pairs, the one that shows the most first. Both pictures of a pair show the same page at the same size with the same data, in the state where the change is seen, so that nothing but the change differs. Frame what changed, large enough to read, with enough around it to know the page. Use a phone's width only when the change is for phones. When a page needs a sign-in or data you do not have, put the changed parts on a temporary page in both checkouts with the same made-up data, and say so in `note`.",
    `Save each picture as a PNG in ${folders.shots}, then look at it. A sign-in page, an error, a loading state or an empty page shows nothing: fix it or leave it out.`,
    'Hand in the full path of each picture. Leave out `before` for something that is new and `after` for something that is gone. `shows` names what the pair shows, in a few plain words such as "Pricing page, plan cards". `note` is empty, or one plain sentence the owner needs to read the pictures right.',
    "Spend 15 minutes at most. If nothing looks different, or it cannot be shown here, hand in no pictures and say why in `note`. Stop the servers you started. After you submit, reply in one plain sentence.",
  ].join("\n\n");
};
