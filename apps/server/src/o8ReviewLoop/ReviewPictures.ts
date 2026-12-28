/**
 * The files behind the before and after pictures of a passed change: a checkout of each side while
 * they are taken, and the pictures themselves for as long as the review is worth looking at. They
 * stay on this computer.
 */
import type {
  O8ReviewLoop,
  O8ReviewPicture,
  O8ReviewPicturePair,
} from "@oper8/contracts/o8ReviewLoop";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { HEADER_IMAGE_EXTENSIONS, readImageDimensionsFromHeader } from "../assets/MediaFile.ts";
import * as ServerConfig from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";
import type { HandedInPicture, PictureFolders } from "./pictureRules.ts";
import { describe, slugOf } from "./reviewLoopRules.ts";
import { makeThrowawayCheckouts } from "./throwawayCheckouts.ts";

const MAX_PICTURE_BYTES = 10 * 1024 * 1024;
const KEPT_DAYS_AFTER_THE_END = 30;

export class ReviewPicturesError extends Schema.TaggedError<ReviewPicturesError>()(
  "ReviewPicturesError",
  { message: Schema.String },
) {}

export class ReviewPictures extends Context.Service<
  ReviewPictures,
  {
    /** Checks out both sides of the change, in place of what an earlier try left. */
    readonly open: (input: {
      readonly loopId: string;
      readonly workspaceRoot: string;
      readonly baseSha: string;
      readonly headSha: string;
    }) => Effect.Effect<PictureFolders, ReviewPicturesError>;
    /**
     * Keeps the pictures that were handed in, in place of older ones of this pull request. A pair
     * with a file that is no picture is left out, since half of it would tell the owner a lie.
     */
    readonly keep: (input: {
      readonly loopId: string;
      readonly headSha: string;
      readonly pictures: ReadonlyArray<HandedInPicture>;
    }) => Effect.Effect<ReadonlyArray<O8ReviewPicturePair>, ReviewPicturesError>;
    /** Removes the checkouts and stops what still runs in them. */
    readonly close: (loopId: string) => Effect.Effect<void>;
    /** Clears what a crash left behind, and the pictures of reviews that ended long ago. */
    readonly sweep: (loops: ReadonlyArray<O8ReviewLoop>) => Effect.Effect<void>;
  }
>()("oper8/o8ReviewLoop/ReviewPictures") {}

const make = Effect.gen(function* () {
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = path.join(stateDir, "o8-review-pictures");
  const work = path.join(root, "work");
  const kept = path.join(root, "kept");
  const checkouts = yield* makeThrowawayCheckouts(work);
  const workOf = (loopId: string) => path.join(work, slugOf(loopId));
  const keptOf = (loopId: string) => path.join(kept, slugOf(loopId));
  const failed = Effect.mapError(
    (cause: unknown) => new ReviewPicturesError({ message: describe(cause) }),
  );

  const open: ReviewPictures["Service"]["open"] = Effect.fn("O8ReviewPictures.open")(function* ({
    loopId,
    workspaceRoot,
    baseSha,
    headSha,
  }) {
    const folder = workOf(loopId);
    if (yield* fs.exists(folder)) yield* checkouts.clear(folder);
    const shots = path.join(folder, "pictures");
    yield* fs.makeDirectory(shots, { recursive: true });
    // The project may be a folder inside its repository.
    const { stdout } = yield* checkouts.runGit(workspaceRoot, ["rev-parse", "--show-prefix"]);
    const [before, after] = [path.join(folder, "before"), path.join(folder, "after")];
    yield* checkouts.add({ workspaceRoot, checkout: before, sha: baseSha });
    yield* checkouts.add({ workspaceRoot, checkout: after, sha: headSha });
    const inside = (checkout: string) => path.join(checkout, stdout.trim());
    return { before: inside(before), after: inside(after), shots };
  }, failed);

  const keep: ReviewPictures["Service"]["keep"] = Effect.fn("O8ReviewPictures.keep")(function* ({
    loopId,
    headSha,
    pictures,
  }) {
    const folder = keptOf(loopId);
    yield* fs.makeDirectory(folder, { recursive: true });
    const written = new Set<string>();

    /** Null for a side that was left out, undefined for a file that is no picture. */
    const keepOne = Effect.fn("O8ReviewPictures.keepOne")(
      function* (given: string | undefined, name: string) {
        if (given === undefined || given.trim() === "") return null;
        const source = yield* fs.realPath(
          path.resolve(workOf(loopId), "pictures", given.trim().replace(/^file:\/\//, "")),
        );
        const extension = path.extname(source).toLowerCase();
        if (!HEADER_IMAGE_EXTENSIONS.has(extension)) return undefined;
        if ((yield* fs.stat(source)).size > MAX_PICTURE_BYTES) return undefined;
        const size = yield* readImageDimensionsFromHeader(source);
        if (size === null) return undefined;
        const file = `${name}${extension}`;
        yield* fs.copyFile(source, path.join(folder, file));
        written.add(file);
        const picture: O8ReviewPicture = {
          path: path.join(folder, file),
          width: size.width,
          height: size.height,
        };
        return picture;
      },
      Effect.orElseSucceed(() => undefined),
    );

    const pairs: Array<O8ReviewPicturePair> = [];
    for (const [index, { shows, ...given }] of pictures.entries()) {
      const name = `${headSha.slice(0, 12)}-${index + 1}`;
      const before = yield* keepOne(given.before, `${name}-before`);
      const after = yield* keepOne(given.after, `${name}-after`);
      if (before === undefined || after === undefined || (before ?? after) === null) continue;
      pairs.push({ shows: shows.trim(), before, after });
    }
    for (const file of yield* fs.readDirectory(folder))
      if (!written.has(file)) yield* fs.remove(path.join(folder, file), { recursive: true });
    return pairs;
  }, failed);

  const sweep: ReviewPictures["Service"]["sweep"] = Effect.fn("O8ReviewPictures.sweep")(
    function* (loops) {
      const taking = new Set(
        loops.flatMap(({ id, pictures }) => (pictures?.endedAt === null ? [slugOf(id)] : [])),
      );
      for (const name of checkouts.leftOver)
        if (!taking.has(name)) yield* checkouts.clear(path.join(work, name));
      const oldest = DateTime.formatIso(
        DateTime.subtract(yield* DateTime.now, { days: KEPT_DAYS_AFTER_THE_END }),
      );
      const wanted = new Set(
        loops.flatMap(({ id, status, updatedAt }) =>
          (status === "merged" || status === "closed") && updatedAt < oldest ? [] : [slugOf(id)],
        ),
      );
      if (!(yield* fs.exists(kept))) return;
      for (const name of yield* fs.readDirectory(kept))
        if (!wanted.has(name)) yield* fs.remove(path.join(kept, name), { recursive: true });
    },
    Effect.ignore({ log: true }),
  );

  const close: ReviewPictures["Service"]["close"] = Effect.fn("O8ReviewPictures.close")(
    function* (loopId) {
      yield* checkouts.clear(workOf(loopId));
    },
  );

  return ReviewPictures.of({ open, keep, close, sweep });
});

export const layer = Layer.effect(ReviewPictures, make).pipe(Layer.provide(ProcessRunner.layer));
