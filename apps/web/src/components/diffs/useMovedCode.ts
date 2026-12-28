import {
  hydratePartialDiff,
  type AnnotationSide,
  type FileDiffContentsLoader,
  type FileDiffMetadata,
} from "@pierre/diffs";
import {
  findMovedCode,
  foldedBlocks,
  foldMovedFile,
  type DiffLine,
  type FoldedFile,
  type MovedCodeFold,
  type MovedFile,
} from "@oper8/client-runtime/moved-code";
import * as Schema from "effect/Schema";
import { useState } from "react";

import { useLocalStorage } from "~/hooks/useLocalStorage";
import { useStableCallback } from "~/hooks/useStableCallback";

const HIDE_MOVED_CODE_STORAGE_KEY = "o8.diffHideMovedCode";
const NOTHING_SHOWN: ReadonlySet<string> = new Set();

export type MovedCode = ReturnType<typeof useMovedCode>;

/** Keeps the last search and each file's fold, so a render that changes neither redraws nothing. */
function createMovedCodeCache() {
  let diffs: ReadonlyArray<FileDiffMetadata> = [];
  let found: ReadonlyArray<MovedFile> = [];
  let folds = new WeakMap<FileDiffMetadata, { key: string; result: FoldedFile | null }>();
  return {
    /** `_opened` is new after a file's unchanged lines load, which rewrites its diff in place. */
    find(next: ReadonlyArray<FileDiffMetadata>, _opened: object) {
      const loaded = next.filter((file) => file.hunks.length > 0);
      if (
        loaded.length !== found.length ||
        loaded.some((file, index) => file !== diffs[index] || file.hunks !== found[index]!.hunks)
      ) {
        diffs = loaded;
        found = findMovedCode(loaded);
        folds = new WeakMap();
      }
      return found;
    },
    fold(file: FileDiffMetadata, shown: ReadonlySet<string>, kept: ReadonlyArray<DiffLine>) {
      const index = diffs.indexOf(file);
      if (index < 0 || found[index]!.runs.length === 0) return null;
      const key = JSON.stringify([[...shown], kept]);
      const cached = folds.get(file);
      if (cached?.key === key) return cached.result;
      const result = foldMovedFile(found, index, shown, kept);
      folds.set(file, { key, result });
      return result;
    },
  };
}

/** Leaves code that only moved out of a diff, with a note where it was, until it is asked for. */
export function useMovedCode(files: ReadonlyArray<FileDiffMetadata>, scope: string) {
  const [hidden, setHidden] = useLocalStorage(HIDE_MOVED_CODE_STORAGE_KEY, true, Schema.Boolean);
  const [opened, setOpened] = useState({ scope, blocks: NOTHING_SHOWN });
  const [cache] = useState(createMovedCodeCache);
  const found = cache.find(files, opened);
  const shown = opened.scope === scope ? opened.blocks : NOTHING_SHOWN;
  return {
    any: found.some(({ runs }) => runs.length > 0),
    hidden,
    setHidden: (next: boolean) => {
      setHidden(next);
      setOpened({ scope, blocks: NOTHING_SHOWN });
    },
    fold: (file: FileDiffMetadata, kept: ReadonlyArray<DiffLine>) =>
      hidden ? cache.fold(file, shown, kept) : null,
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

/** Puts each fold on its line. One line has one annotation, so a fold joins a comment there. */
export function withMovedCode<
  Metadata extends { folds?: ReadonlyArray<MovedCodeFold> | undefined },
>(
  annotations: ReadonlyArray<{ side: AnnotationSide; lineNumber: number; metadata: Metadata }>,
  folds: ReadonlyArray<MovedCodeFold>,
  empty: Metadata,
) {
  const result = [...annotations];
  for (const fold of folds) {
    const { side, lineNumber } = fold;
    const index = result.findIndex((at) => at.side === side && at.lineNumber === lineNumber);
    const metadata = result[index]?.metadata ?? empty;
    const joined = {
      side,
      lineNumber,
      metadata: { ...metadata, folds: [...(metadata.folds ?? []), fold] },
    };
    if (index < 0) result.push(joined);
    else result[index] = joined;
  }
  return result;
}
