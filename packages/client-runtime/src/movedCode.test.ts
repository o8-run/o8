import { parseDiffFromFile, type FileDiffMetadata } from "@pierre/diffs";
import { parsePatchFiles } from "@pierre/diffs/utils/parsePatchFiles";
import { expect, it } from "vite-plus/test";

import { findMovedCode, foldMovedFile } from "./movedCode.ts";

const block = [
  "export function rank(items: Item[]) {",
  "  const scored = items.map((item) => score(item));",
  "  const best = Math.max(...scored);",
  "",
  "  return scored.toSorted((a, b) => b.total - a.total);",
  "}",
];
const parse = (patch: string) => parsePatchFiles(patch).flatMap(({ files }) => files);
const lines = (prefix: string, text: ReadonlyArray<string>) =>
  text.map((line) => `${prefix}${line}\n`).join("");
const fold = (patch: string, shown: ReadonlyArray<string> = []) => {
  const files = findMovedCode(parse(patch));
  return files.map((_, index) => foldMovedFile(files, index, new Set(shown)));
};
const patch = `diff --git a/server.ts b/server.ts
--- a/server.ts
+++ b/server.ts
@@ -10,9 +10,3 @@
 before one
 before two
${lines("-", block)} after
@@ -40,2 +34,2 @@
 near
-old line
+new line
diff --git a/rank.ts b/rank.ts
new file mode 100644
--- /dev/null
+++ b/rank.ts
@@ -0,0 +1,8 @@
+import { score } from "./score";
+
${lines("+", block)}`;

it("leaves a block that moved to another file out of both, and says where it went", () => {
  const [server, rank] = fold(patch);
  expect(server!.folds).toMatchObject([
    { lines: 6, direction: "to", path: "rank.ts", line: null, side: "additions", lineNumber: 11 },
  ]);
  expect(rank!.folds).toMatchObject([
    { lines: 6, direction: "from", path: "server.ts", side: "additions", lineNumber: 1 },
  ]);
  // Only the line the block sits under is left of the first hunk; the rest joins the gap below it.
  expect(
    server!.fileDiff.hunks.map((hunk) => [
      hunk.deletionStart,
      hunk.deletionCount,
      hunk.additionStart,
      hunk.additionCount,
      hunk.collapsedBefore,
    ]),
  ).toEqual([
    [11, 1, 11, 1, 10],
    [40, 2, 34, 2, 22],
  ]);
  expect(rank!.fileDiff).toMatchObject({ unifiedLineCount: 1, splitLineCount: 1 });
});

it("shows a block again when asked, and its other half stays out", () => {
  const [server] = fold(patch);
  const [open, rank] = fold(patch, [server!.folds[0]!.id]);
  expect(open).toBeNull();
  expect(rank!.folds).toHaveLength(1);
});

it("keeps a block that has a comment on it", () => {
  const files = findMovedCode(parse(patch));
  const keep = (line: number) =>
    foldMovedFile(files, 1, new Set(), [{ side: "additions", line }])?.folds.length ?? 0;
  expect([keep(2), keep(3), keep(8), keep(9)]).toEqual([1, 0, 0, 1]);
});

it("keeps a changed line inside a moved block, and code only indented where it stands", () => {
  const changed = block.with(1, "  const scored = items.map((item) => scoreFast(item));");
  expect(fold(patch.replace(lines("+", block), lines("+", changed)))).toEqual([null, null]);
  const inPlace = `diff --git a/a.ts b/a.ts
--- a/a.ts
+++ b/a.ts
@@ -1,5 +1,8 @@
${lines("-", block)}+if (ready) {
${lines("+  ", block)}+}
`;
  expect(fold(inPlace)).toEqual([null]);
});

it("folds a file whose unchanged lines are loaded, and keeps them where they belong", () => {
  const before = Array.from({ length: 40 }, (_, at) => `line ${at + 1}`);
  const old = [...before.slice(0, 20), ...block, ...before.slice(20)];
  const next = [...before.slice(0, 5), "new line", ...before.slice(5)];
  const text = (all: ReadonlyArray<string>) => all.map((line) => `${line}\n`).join("");
  const [file, other] = [
    parseDiffFromFile(
      { name: "server.ts", contents: text(old) },
      { name: "server.ts", contents: text(next) },
    ),
    parseDiffFromFile(
      { name: "rank.ts", contents: text(["top"]) },
      { name: "rank.ts", contents: text(["top", ...block]) },
    ),
  ];
  const files = findMovedCode([file, other]);
  // The new file as the viewer reads it with every gap opened: number from the hunk, text by index.
  const seen = ({ hunks, additionLines: found }: FileDiffMetadata) => {
    const rows: string[] = [];
    const read = (at: number, from: number, count: number) => {
      for (let row = 0; row < count; row += 1) rows.push(`${at + row} ${found[from + row]}`);
    };
    for (const { additionStart, additionLineIndex, additionCount, collapsedBefore } of hunks) {
      read(
        additionStart - collapsedBefore,
        additionLineIndex - collapsedBefore,
        collapsedBefore + additionCount,
      );
    }
    const last = hunks.at(-1)!;
    const end = last.additionStart + last.additionCount;
    read(end, last.additionLineIndex + last.additionCount, found.length - end + 1);
    return rows;
  };
  expect(file.isPartial).toBe(false);
  expect(seen(foldMovedFile(files, 0, new Set())!.fileDiff)).toEqual(
    next.map((line, at) => `${at + 1} ${line}\n`),
  );
  expect(seen(foldMovedFile(files, 1, new Set())!.fileDiff)).toEqual(["1 top\n"]);
  const { fileDiff } = foldMovedFile(files, 0, new Set())!;
  const last = fileDiff.hunks.at(-1)!;
  expect(fileDiff.deletionLines.length - last.deletionStart - last.deletionCount).toBe(
    fileDiff.additionLines.length - last.additionStart - last.additionCount,
  );
});
