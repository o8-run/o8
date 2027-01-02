import type { FileDiffMetadata } from "@pierre/diffs";

/** One line of a diff. */
export interface ChangeRow {
  readonly kind: "context" | "addition" | "deletion";
  readonly hunk: number;
  /** Rows of one unbroken change share it. */
  readonly segment: number;
  /** Line numbers, and for the side a row is not on, the number its next line has. */
  readonly oldAt: number;
  readonly newAt: number;
  readonly oldIndex: number;
  readonly newIndex: number;
}

/** What the reading needs of a file, so a client that keeps its own shape can pass that. */
export type ChangedFile = Readonly<Pick<FileDiffMetadata, "name" | "type" | "hunks">> & {
  readonly prevName?: string | undefined;
  readonly additionLines: ReadonlyArray<string>;
  readonly deletionLines: ReadonlyArray<string>;
};

const knownRows = new WeakMap<ChangedFile["hunks"], ReadonlyArray<ChangeRow>>();

export function changeRows(file: ChangedFile): ReadonlyArray<ChangeRow> {
  const known = knownRows.get(file.hunks);
  if (known) return known;
  const rows: ChangeRow[] = [];
  let segment = 0;
  for (const [index, hunk] of file.hunks.entries()) {
    let oldAt = hunk.deletionStart + (hunk.deletionCount === 0 ? 1 : 0);
    let newAt = hunk.additionStart + (hunk.additionCount === 0 ? 1 : 0);
    const push = (kind: ChangeRow["kind"], oldIndex: number, newIndex: number) => {
      rows.push({ kind, hunk: index, segment, oldAt, newAt, oldIndex, newIndex });
      if (kind !== "addition") oldAt += 1;
      if (kind !== "deletion") newAt += 1;
    };
    for (const content of hunk.hunkContent) {
      segment += 1;
      const { deletionLineIndex: oldIndex, additionLineIndex: newIndex } = content;
      if (content.type === "context") {
        for (let at = 0; at < content.lines; at += 1) push("context", oldIndex + at, newIndex + at);
        continue;
      }
      for (let at = 0; at < content.deletions; at += 1) push("deletion", oldIndex + at, newIndex);
      for (let at = 0; at < content.additions; at += 1) {
        push("addition", oldIndex + content.deletions, newIndex + at);
      }
    }
  }
  knownRows.set(file.hunks, rows);
  return rows;
}

export const rowText = (file: ChangedFile, row: ChangeRow) =>
  (row.kind === "deletion" ? file.deletionLines[row.oldIndex] : file.additionLines[row.newIndex]) ??
  "";
