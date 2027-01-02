import * as HostProcess from "@oper8/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as ProcessRunner from "../processRunner.ts";

export class MovieReadError extends Schema.TaggedError<MovieReadError>()("MovieReadError", {
  message: Schema.String,
}) {}

export interface MoviePicture {
  readonly atSeconds: number;
  readonly jpeg: Uint8Array;
}

/** Nothing to install on a Mac: its own movie reader, through the script runner every Mac has. */
const MAC_SCRIPT = `
ObjC.import("AVFoundation");
ObjC.import("AppKit");
ObjC.import("CoreMedia");
function run([path, folder, edge, ...times]) {
  const movie = $.NSClassFromString("AVURLAsset").assetWithURL($.NSURL.fileURLWithPath(path));
  const seconds = $.CMTimeGetSeconds(movie.duration);
  const reader = $.NSClassFromString("AVAssetImageGenerator").assetImageGeneratorWithAsset(movie);
  reader.appliesPreferredTrackTransform = true;
  reader.maximumSize = $.CGSizeMake(Number(edge), Number(edge));
  reader.requestedTimeToleranceBefore = $.CMTimeMake(0, 600);
  reader.requestedTimeToleranceAfter = $.CMTimeMake(0, 600);
  times.forEach((time, index) => {
    const at = $.CMTimeMakeWithSeconds(Number(time), 600);
    const image = reader.copyCGImageAtTimeActualTimeError(at, null, null);
    if (!image) return;
    const jpeg = $.NSBitmapImageRep.alloc
      .initWithCGImage(image)
      .representationUsingTypeProperties($.NSBitmapImageFileTypeJPEG, $({ NSImageCompressionFactor: 0.65 }));
    jpeg.writeToFileAtomically(folder + "/" + index + ".jpg", true);
  });
  return String(seconds);
}`;

const FFMPEG_LENGTH = /Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/;

const cannotRead = () =>
  new MovieReadError({ message: "This file could not be read as a movie. Is it a video?" });

/** Reads a movie's length and cuts pictures out of it, by whatever this computer has for that. */
export const makeMovieReader = Effect.fn("MoviePictures.makeMovieReader")(function* (
  movie: string,
) {
  const runner = yield* ProcessRunner.ProcessRunner;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const mac = (yield* HostProcess.Platform) === "darwin";
  const run = (command: string, args: ReadonlyArray<string>) =>
    runner.run({ command, args, timeout: "40 seconds", outputMode: "truncate" });
  const onMac = (args: ReadonlyArray<string>) =>
    run("/usr/bin/osascript", ["-l", "JavaScript", "-e", MAC_SCRIPT, movie, ...args]).pipe(
      Effect.mapError(cannotRead),
    );
  const ffmpeg = (args: ReadonlyArray<string>) =>
    run("ffmpeg", ["-hide_banner", "-nostdin", ...args]).pipe(
      Effect.mapError((error) =>
        error._tag === "ProcessSpawnError"
          ? new MovieReadError({
              message: "This computer needs ffmpeg to read movies. Install it, then try again.",
            })
          : cannotRead(),
      ),
    );

  const seconds = Effect.gen(function* () {
    if (mac) return Number((yield* onMac(["", "0"])).stdout.trim());
    // Without an output ffmpeg describes the movie and ends with an error code.
    const [, hours, minutes, rest] =
      FFMPEG_LENGTH.exec((yield* ffmpeg(["-i", movie])).stderr) ?? [];
    return Number(hours) * 3_600 + Number(minutes) * 60 + Number(rest);
  }).pipe(
    Effect.filterOrFail((length) => Number.isFinite(length) && length > 0, cannotRead),
    Effect.withSpan("MoviePictures.seconds"),
  );

  const pictures = Effect.fn("MoviePictures.pictures")(
    function* (times: ReadonlyArray<number>, longestEdge: number) {
      const folder = yield* fs.makeTempDirectoryScoped({ prefix: "o8-movie-" });
      if (mac) yield* onMac([folder, String(longestEdge), ...times.map(String)]);
      else
        yield* Effect.forEach(
          times,
          (time, index) =>
            ffmpeg([
              "-ss",
              String(time),
              "-i",
              movie,
              "-frames:v",
              "1",
              "-vf",
              `scale=w=${longestEdge}:h=${longestEdge}:force_original_aspect_ratio=decrease:force_divisible_by=2`,
              path.join(folder, `${index}.jpg`),
            ]),
          { concurrency: 3 },
        );
      const taken = yield* Effect.forEach(times, (atSeconds, index) =>
        fs.readFile(path.join(folder, `${index}.jpg`)).pipe(
          Effect.map((jpeg): ReadonlyArray<MoviePicture> => [{ atSeconds, jpeg }]),
          Effect.orElseSucceed((): ReadonlyArray<MoviePicture> => []),
        ),
      );
      return taken.flat();
    },
    Effect.scoped,
    Effect.mapError((error) => (error._tag === "MovieReadError" ? error : cannotRead())),
  );

  return { seconds, pictures };
});
