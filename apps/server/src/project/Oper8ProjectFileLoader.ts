import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { OPER8_PROJECT_FILE_NAME, type Oper8ProjectFile } from "@oper8/contracts/oper8ProjectFile";
import { Oper8ProjectFileFromJson } from "@oper8/shared/oper8ProjectFile";

import { projectFileProbe } from "../workspace/WorkspacePaths.ts";

const decodeOper8ProjectFileJson = Schema.decodeEffect(Oper8ProjectFileFromJson);

export class Oper8ProjectFileLoadError extends Schema.TaggedError<Oper8ProjectFileLoadError>()(
  "Oper8ProjectFileLoadError",
  {
    operation: Schema.Literals(["read", "decode"]),
    workspaceRoot: Schema.String,
    filePath: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Failed to ${this.operation} ${OPER8_PROJECT_FILE_NAME} at ${this.filePath}.`;
  }
}

export class Oper8ProjectFileLoader extends Context.Service<
  Oper8ProjectFileLoader,
  {
    /**
     * Missing/unreadable/invalid files return none, with warnings for invalid files. Fails only when
     * the read timed out, because then the file may exist and callers must not cache its absence.
     */
    readonly load: (
      workspaceRoot: string,
    ) => Effect.Effect<Option.Option<Oper8ProjectFile>, Oper8ProjectFileLoadError>;
  }
>()("oper8/project/Oper8ProjectFileLoader") {}

const logOper8ProjectFileLoadError = (error: Oper8ProjectFileLoadError) =>
  Effect.logWarning(error).pipe(
    Effect.annotateLogs({
      operation: error.operation,
      workspaceRoot: error.workspaceRoot,
      filePath: error.filePath,
      errorTag: error._tag,
    }),
  );

/** @public */
export const make = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const load: Oper8ProjectFileLoader["Service"]["load"] = Effect.fn("Oper8ProjectFileLoader.load")(
    function* (workspaceRoot) {
      const filePath = path.join(workspaceRoot, OPER8_PROJECT_FILE_NAME);
      const raw = yield* projectFileProbe(fileSystem.readFileString(filePath)).pipe(
        Effect.asSome,
        Effect.catchTags({
          PlatformError: (error) => {
            if (error.reason._tag === "NotFound") return Effect.succeed(Option.none<string>());
            const failure = new Oper8ProjectFileLoadError({
              operation: "read",
              workspaceRoot,
              filePath,
              cause: error,
            });
            return error.reason._tag === "TimedOut"
              ? Effect.fail(failure)
              : logOper8ProjectFileLoadError(failure).pipe(Effect.as(Option.none<string>()));
          },
        }),
      );
      if (Option.isNone(raw)) {
        return Option.none<Oper8ProjectFile>();
      }
      return yield* decodeOper8ProjectFileJson(raw.value).pipe(
        Effect.asSome,
        Effect.catchTags({
          SchemaError: (error) =>
            logOper8ProjectFileLoadError(
              new Oper8ProjectFileLoadError({
                operation: "decode",
                workspaceRoot,
                filePath,
                cause: error,
              }),
            ).pipe(Effect.as(Option.none<Oper8ProjectFile>())),
        }),
      );
    },
  );

  return Oper8ProjectFileLoader.of({ load });
});

export const layer = Layer.effect(Oper8ProjectFileLoader, make);
