import { OrchestratorMcpFailure } from "@oper8/contracts/orchestratorMcp";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";

import * as ServerConfig from "../config.ts";
import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../mcp/McpToolAccess.ts";
import { loadCaller } from "../mcp/threadAccess.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ProcessRunner from "../processRunner.ts";
import { makeMovieReader } from "./moviePictures.ts";

const OVERVIEW_PICTURES = 8;
const OVERVIEW_EDGE = 768;
const MOST_TIMES = 6;
const FULL_EDGE = 1_920;
/** The end of a movie has no picture of its own. */
const BEFORE_THE_END = 0.1;

const Picture = Schema.Struct({
  atSeconds: Schema.Number,
  mimeType: Schema.Literal("image/jpeg"),
  data: Schema.String,
});

export const O8MoviePicturesTool = Tool.make("o8_movie_pictures", {
  description: `Look at a movie, such as a screen recording attached to a message: you get pictures cut out of it. Call it with the path alone first, for ${OVERVIEW_PICTURES} small pictures spread over the whole movie. Then call it again with the times that matter, for sharp ones: where something changes, where the person drew or said what is wrong, and just before and after it. Needs no ffmpeg.`,
  parameters: Schema.Struct({
    path: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(4_096)).annotate({
      description: "The movie, by absolute path.",
    }),
    times: Schema.optionalKey(
      Schema.Array(Schema.Number.check(Schema.isGreaterThanOrEqualTo(0)))
        .check(Schema.isMaxLength(MOST_TIMES))
        .annotate({
          description: `Moments to see in full size, in seconds from the start: 1:05 is 65. Up to ${MOST_TIMES}.`,
        }),
    ),
  }),
  success: Schema.Struct({ lengthSeconds: Schema.Number, pictures: Schema.Array(Picture) }),
  failure: OrchestratorMcpFailure,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    ProcessRunner.ProcessRunner,
    ServerConfig.ServerConfig,
    FileSystem.FileSystem,
    Path.Path,
  ],
})
  .annotate(Tool.Title, "Look at a movie")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const O8MovieToolkit = Toolkit.make(O8MoviePicturesTool);

const refuse = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });

/** A supervised agent asks before it reads files, so it may only name what somebody attached. */
const readableMovie = Effect.fn("MovieMcpTools.readableMovie")(function* (given: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { attachmentsDir } = yield* ServerConfig.ServerConfig;
  const { limits } = yield* loadCaller();
  const missing = () => refuse(`There is no file at ${given}.`);
  const movie = yield* fs.realPath(given).pipe(Effect.mapError(missing));
  const attachments = yield* fs.realPath(attachmentsDir).pipe(Effect.mapError(missing));
  if (limits.runtimeMode !== "full-access" && !movie.startsWith(attachments + path.sep)) {
    return yield* new OrchestratorMcpFailure({
      code: "capability_denied",
      message: "Only full-access threads may look at movies that are not attached to a message.",
    });
  }
  return movie;
});

export const layerHandlers = McpToolAccess.toLayer(O8MovieToolkit, {
  o8_movie_pictures: McpToolAccess.readsAsCaller(({ path, times = [] }) =>
    Effect.gen(function* () {
      const movie = yield* makeMovieReader(yield* readableMovie(path));
      const seconds = yield* movie.seconds;
      const last = Math.max(0, seconds - BEFORE_THE_END);
      const overview = times.length === 0;
      const pictures = yield* movie.pictures(
        overview
          ? Array.from(
              { length: OVERVIEW_PICTURES },
              (_, index) => (last * index) / (OVERVIEW_PICTURES - 1),
            )
          : times.map((time) => Math.min(time, last)),
        overview ? OVERVIEW_EDGE : FULL_EDGE,
      );
      if (pictures.length === 0) return yield* refuse("No picture could be cut out of this movie.");
      return {
        lengthSeconds: Math.round(seconds * 10) / 10,
        pictures: pictures.map(({ atSeconds, jpeg }) => ({
          atSeconds: Math.round(atSeconds * 10) / 10,
          mimeType: "image/jpeg" as const,
          data: Buffer.from(jpeg).toString("base64"),
        })),
      };
    }).pipe(
      Effect.mapError((error) => (error._tag === "MovieReadError" ? refuse(error.message) : error)),
    ),
  ),
});
