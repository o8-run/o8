import {
  hydratePartialDiff,
  type AnnotationSide,
  type FileDiffContentsLoader,
  type FileDiffMetadata,
} from "@pierre/diffs";
import {
  fileHeadline,
  foldedBlocks,
  foldFile,
  hasStory,
  readChanges,
  type DiffLine,
  type FileHeadline,
  type FoldedFile,
  type PlacedMark,
  type ReadFile,
} from "@oper8/client-runtime/change-story";
import * as Schema from "effect/Schema";
import { useState } from "react";

import { useLocalStorage } from "~/hooks/useLocalStorage";
import { useStableCallback } from "~/hooks/useStableCallback";

/** From when moved code was all this view knew; the choice made then still counts. */
const TELL_STORY_STORAGE_KEY = "o8.diffHideMovedCode";
const NOTHING_SHOWN: ReadonlySet<string> = new Set();

export type ChangeStory = ReturnType<typeof useChangeStory>;

/** Keeps the last reading and each file's fold, so a render that changes neither redraws nothing. */
function createStoryCache() {
  let diffs: ReadonlyArray<FileDiffMetadata> = [];
  let found: ReadonlyArray<ReadFile> = [];
  let folds = new WeakMap<FileDiffMetadata, { key: string; result: FoldedFile | null }>();
  return {
    /** `_opened` is new after a file's unchanged lines load, which rewrites its diff in place. */
    read(next: ReadonlyArray<FileDiffMetadata>, _opened: object) {
      const loaded = next.filter((file) => file.hunks.length > 0);
      if (
        loaded.length !== found.length ||
        loaded.some((file, index) => file !== diffs[index] || file.hunks !== found[index]!.hunks)
      ) {
        diffs = loaded;
        found = readChanges(loaded);
        folds = new WeakMap();
      }
      return found;
    },
    fold(read: ReadFile | undefined, shown: ReadonlySet<string>, kept: ReadonlyArray<DiffLine>) {
      if (!read || !hasStory(read)) return null;
      const { file } = read;
      const key = JSON.stringify([[...shown], kept]);
      const cached = folds.get(file);
      if (cached?.key === key) return cached.result;
      const result = foldFile(read, shown, kept);
      folds.set(file, { key, result });
      return result;
    },
  };
}

/**
 * Leaves what a plain sentence can explain out of a diff, such as code that only moved, with that
 * sentence where it was, until it is asked for.
 */
export function useChangeStory(files: ReadonlyArray<FileDiffMetadata>, scope: string) {
  const [told, setTold] = useLocalStorage(TELL_STORY_STORAGE_KEY, true, Schema.Boolean);
  const [opened, setOpened] = useState({ scope, blocks: NOTHING_SHOWN });
  const [cache] = useState(createStoryCache);
  const read = cache.read(files, opened);
  const any = read.some(hasStory);
  const readingOf = (file: FileDiffMetadata) => read.find((one) => one.file === file);
  const shown = opened.scope === scope ? opened.blocks : NOTHING_SHOWN;
  return {
    any,
    told,
    setTold: (next: boolean) => {
      setTold(next);
      setOpened({ scope, blocks: NOTHING_SHOWN });
    },
    fold: (file: FileDiffMetadata, kept: ReadonlyArray<DiffLine>) =>
      told ? cache.fold(readingOf(file), shown, kept) : null,
    /** Null for a change that has nothing to explain, so its headers stay as they are. */
    headline: (file: FileDiffMetadata) => {
      const reading = told && any ? readingOf(file) : undefined;
      return reading ? fileHeadline(reading) : null;
    },
    show: useStableCallback((id: string) =>
      setOpened({ scope, blocks: new Set([...shown, ...foldedBlocks(id)]) }),
    ),
    /**
     * Loads a file's unchanged lines. They fit the whole file, not a copy with blocks left out, so
     * they go into that and the copy is made again. The copy's own load has nothing left to do.
     */
    loadFile: async (file: FileDiffMetadata, load: FileDiffContentsLoader) => {
      const whole = files.includes(file) ? undefined : files.find(({ name }) => name === file.name);
      if (!whole) return load(file);
      const contents = await load(whole);
      if (whole.isPartial) hydratePartialDiff("merge", whole, contents);
      setOpened((current) => ({ ...current }));
      return new Promise<never>(() => {});
    },
  };
}

/** Changes when what is said about a file does, so the viewer draws it again. */
export const storyVersion = (folded: FoldedFile | null, headline: FileHeadline | null) =>
  folded || headline
    ? JSON.stringify([
        headline,
        folded?.fileDiff.isPartial,
        folded?.marks.map(({ fold, note, side, lineNumber }) => [
          fold ? [fold.id, fold.what] : note,
          side,
          lineNumber,
        ]),
      ])
    : "";

/** Puts each mark on its line. One line has one annotation, so a mark joins a comment there. */
export function withStory<Metadata extends { marks?: ReadonlyArray<PlacedMark> | undefined }>(
  annotations: ReadonlyArray<{ side: AnnotationSide; lineNumber: number; metadata: Metadata }>,
  marks: ReadonlyArray<PlacedMark>,
  empty: Metadata,
) {
  const result = [...annotations];
  for (const mark of marks) {
    const { side, lineNumber } = mark;
    const index = result.findIndex((at) => at.side === side && at.lineNumber === lineNumber);
    const metadata = result[index]?.metadata ?? empty;
    const joined = {
      side,
      lineNumber,
      metadata: { ...metadata, marks: [...(metadata.marks ?? []), mark] },
    };
    if (index < 0) result.push(joined);
    else result[index] = joined;
  }
  return result;
}
