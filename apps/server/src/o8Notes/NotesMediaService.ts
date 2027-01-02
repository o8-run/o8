import {
  O8NotesError,
  type O8NotesSaveMediaInput,
  type O8NotesSaveMediaResult,
} from "@oper8/contracts/o8Notes";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import {
  PENDING_ATTACHMENT_THREAD_SEGMENT,
  resolveAttachmentPathById,
} from "../attachmentStore.ts";
import * as ServerConfig from "../config.ts";
import * as KnownWorkspaces from "../workspace/KnownWorkspaces.ts";

const NOTES_ASSETS_DIR = ".o8/notes-assets";
const GIT_EXCLUDE_ENTRY = ".o8/notes-assets/";

function sanitizeFileSegment(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "")
    .slice(0, 64);
  return cleaned.length > 0 ? cleaned : "media";
}

export class NotesMediaService extends Context.Service<
  NotesMediaService,
  {
    readonly saveMedia: (
      input: O8NotesSaveMediaInput,
    ) => Effect.Effect<O8NotesSaveMediaResult, O8NotesError>;
  }
>()("oper8/o8Notes/NotesMediaService") {}

const make = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { attachmentsDir } = yield* ServerConfig.ServerConfig;
  const knownWorkspaces = yield* KnownWorkspaces.KnownWorkspaces;

  const ensureGitExclude = Effect.fn("NotesMediaService.ensureGitExclude")(function* (cwd: string) {
    const dotGit = path.join(cwd, ".git");
    const stat = yield* fileSystem.stat(dotGit).pipe(Effect.orElseSucceed(() => null));
    if (!stat) return;
    let gitDir: string | null = null;
    if (stat.type === "Directory") {
      gitDir = dotGit;
    } else if (stat.type === "File") {
      const text = yield* fileSystem.readFileString(dotGit).pipe(Effect.orElseSucceed(() => ""));
      const match = text.match(/^gitdir:\s*(.+)$/m);
      if (match?.[1]) {
        gitDir = path.resolve(cwd, match[1].trim());
      }
    }
    if (!gitDir) return;
    const infoDir = path.join(gitDir, "info");
    const excludePath = path.join(infoDir, "exclude");
    const existing = yield* fileSystem
      .readFileString(excludePath)
      .pipe(Effect.orElseSucceed(() => ""));
    if (existing.split(/\r?\n/).some((line) => line.trim() === GIT_EXCLUDE_ENTRY)) {
      return;
    }
    yield* fileSystem.makeDirectory(infoDir, { recursive: true }).pipe(Effect.ignore);
    const suffix = existing.length > 0 && !existing.endsWith("\n") ? "\n" : "";
    yield* fileSystem
      .writeFileString(excludePath, `${existing}${suffix}${GIT_EXCLUDE_ENTRY}\n`)
      .pipe(Effect.ignore);
  });

  const saveMedia = Effect.fn("NotesMediaService.saveMedia")(function* (
    input: O8NotesSaveMediaInput,
  ) {
    yield* knownWorkspaces
      .assertContains(input.cwd)
      .pipe(Effect.mapError((error) => new O8NotesError({ message: error.message })));

    if (!input.attachmentId.toLowerCase().startsWith(`${PENDING_ATTACHMENT_THREAD_SEGMENT}-`)) {
      return yield* new O8NotesError({
        message: "Only pending uploads can be saved to oper8 notes.",
      });
    }

    const sourcePath = resolveAttachmentPathById({
      attachmentsDir,
      attachmentId: input.attachmentId,
    });
    if (!sourcePath) {
      return yield* new O8NotesError({ message: "Uploaded media file was not found on server." });
    }

    const sourceExt = path.extname(sourcePath).toLowerCase() || ".bin";
    const requestedName = input.fileName
      ? path.basename(input.fileName)
      : path.basename(sourcePath);
    const requestedStem = path.basename(requestedName, path.extname(requestedName));
    const now = yield* DateTime.now;
    const stamp = DateTime.formatIso(now)
      .replace(/[-:TZ.]/g, "")
      .slice(0, 14);
    const shortId = input.attachmentId.replace(/^pending-/i, "").slice(0, 8);
    const finalName = `${stamp}-${shortId}-${sanitizeFileSegment(requestedStem)}${sourceExt}`;
    const destDir = path.join(input.cwd, NOTES_ASSETS_DIR);
    const destPath = path.join(destDir, finalName);

    yield* fileSystem.makeDirectory(destDir, { recursive: true }).pipe(
      Effect.mapError(
        (cause) =>
          new O8NotesError({
            message: `Could not create notes assets folder: ${String(cause)}`,
          }),
      ),
    );
    // A repository can hold this folder as a link to somewhere else on the disk.
    const inWorkspace = yield* Effect.all([
      fileSystem.realPath(destDir),
      fileSystem.realPath(input.cwd),
    ]).pipe(
      Effect.map(([real, workspace]) => real === path.join(workspace, NOTES_ASSETS_DIR)),
      Effect.orElseSucceed(() => false),
    );
    if (!inWorkspace) {
      return yield* new O8NotesError({
        message: "The notes folder of this project leads somewhere else, so nothing was saved.",
      });
    }
    yield* fileSystem.copyFile(sourcePath, destPath).pipe(
      Effect.mapError(
        (cause) =>
          new O8NotesError({
            message: `Could not save notes media: ${String(cause)}`,
          }),
      ),
    );
    yield* fileSystem.remove(sourcePath, { force: true }).pipe(Effect.ignore);
    yield* ensureGitExclude(input.cwd);

    return {
      relativePath: `${NOTES_ASSETS_DIR}/${finalName}`,
      fileName: finalName,
    };
  });

  return NotesMediaService.of({ saveMedia });
});

export const layer = Layer.effect(NotesMediaService, make);
