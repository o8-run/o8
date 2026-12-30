import { parseDiffFromFile, type FileDiffMetadata } from "@pierre/diffs";
import { parsePatchFiles } from "@pierre/diffs/utils/parsePatchFiles";
import { expect, it } from "vite-plus/test";

import { foldFile, planFolds, readChanges, type FoldedFile, type ReadFile } from "./changeStory.ts";

const block = [
  "export function rank(items: Item[]) {",
  "  const scored = items.map((item) => score(item));",
  "  const best = Math.max(...scored);",
  "",
  "  return scored.toSorted((a, b) => b.total - a.total);",
  "}",
];
const text = (rows: ReadonlyArray<string>) => rows.map((row) => `${row}\n`).join("");
const parse = (patch: string) => parsePatchFiles(patch).flatMap(({ files }) => files);
const lines = (prefix: string, rows: ReadonlyArray<string>) =>
  rows.map((line) => `${prefix}${line}\n`).join("");
const fold = (patch: string, shown: ReadonlyArray<string> = []) => {
  const files = readChanges(parse(patch));
  return files.map((file) => foldFile(file, new Set(shown)));
};
const foldsOf = (folded: FoldedFile | null) =>
  folded?.marks.flatMap(({ fold, side, lineNumber }) =>
    fold ? [{ lines: fold.lines, ...fold.what, side, lineNumber }] : [],
  ) ?? [];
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
  expect(foldsOf(server!)).toMatchObject([
    { lines: 6, direction: "to", path: "rank.ts", line: null, side: "additions", lineNumber: 11 },
  ]);
  expect(foldsOf(rank!)).toMatchObject([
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
  const [open, rank] = fold(patch, [server!.marks[0]!.fold!.id]);
  expect(open).toBeNull();
  expect(rank!.marks).toHaveLength(1);
});

it("keeps a block that has a comment on it", () => {
  const files = readChanges(parse(patch));
  const keep = (line: number) =>
    foldFile(files[1]!, new Set(), [{ side: "additions", line }])?.marks.length ?? 0;
  expect([keep(2), keep(3), keep(8), keep(9)]).toEqual([1, 0, 0, 1]);
});

it("folds a file whose unchanged lines are loaded, and keeps them where they belong", () => {
  const before = Array.from({ length: 40 }, (_, at) => `line ${at + 1}`);
  const old = [...before.slice(0, 20), ...block, ...before.slice(20)];
  const next = [...before.slice(0, 5), "new line", ...before.slice(5)];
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
  const files = readChanges([file, other]);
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
  expect(seen(foldFile(files[0]!, new Set())!.fileDiff)).toEqual(
    next.map((line, at) => `${at + 1} ${line}\n`),
  );
  expect(seen(foldFile(files[1]!, new Set())!.fileDiff)).toEqual(["1 top\n"]);
  const { fileDiff } = foldFile(files[0]!, new Set())!;
  const last = fileDiff.hunks.at(-1)!;
  expect(fileDiff.deletionLines.length - last.deletionStart - last.deletionCount).toBe(
    fileDiff.additionLines.length - last.additionStart - last.additionCount,
  );
});

/** A patch from the old and new text of some files, with their unchanged lines around. */
const change = (...files: ReadonlyArray<readonly [path: string, before: string, after: string]>) =>
  readChanges(
    files.map(([name, before, after]) => ({
      ...parseDiffFromFile({ name, contents: before }, { name, contents: after }),
      type:
        before === ""
          ? ("new" as const)
          : after === ""
            ? ("deleted" as const)
            : ("change" as const),
    })),
  );
/** What a reader is told, and the changed lines still in front of them. */
const read = (files: ReadonlyArray<ReadFile>) =>
  files.map((file) => {
    const plan = planFolds(file, new Set());
    return {
      said:
        plan?.marks.flatMap(({ fold }) => {
          if (!fold) return [];
          const { what } = fold;
          return what.kind === "renamed"
            ? what.names.map(({ from, to, places }) => `${from}>${to} ${places}`)
            : what.kind === "moved"
              ? `${what.direction} ${what.path} ${fold.lines}${what.lost ? ` lost ${what.lost}` : ""}`
              : `${what.kind} ${fold.lines}`;
        }) ?? [],
      left: file.rows.flatMap((row, at) =>
        row.kind === "context" || plan?.out[at]
          ? []
          : row.kind === "addition"
            ? `+${file.file.additionLines[row.newIndex]!.trim()}`
            : `-${file.file.deletionLines[row.oldIndex]!.trim()}`,
      ),
      real: file.realChanges,
    };
  });
const body = Array.from({ length: 14 }, (_, at) => `  steps.push(prepare(item${at}, options));`);
const long = ["export function run(steps: Step[]) {", ...body, "}"];

it("never folds away what changed inside a block that moved", () => {
  const move = (after: ReadonlyArray<string>) =>
    read(change(["old.ts", text(["// top", ...long]), "// top\n"], ["new.ts", "", text(after)]));

  // One character is not the same.
  const [old, moved] = move(long.with(8, long[8]!.replace("options", "option5")));
  expect(old).toMatchObject({ left: [`-${long[8]!.trim()}`], real: 1 });
  expect(moved!.left).toEqual([`+${long[8]!.trim().replace("options", "option5")}`]);
  expect(moved!.real).toBe(1);

  // A line left out on the way shows where it was, and the new place says one is missing.
  const [before, after] = move(long.toSpliced(8, 1));
  expect(before).toMatchObject({ left: [`-${long[8]!.trim()}`], real: 1 });
  expect(after).toMatchObject({ said: ["from old.ts 15 lost 1"], left: [], real: 0 });

  // Two lines that trade places inside it are a change too.
  const swapped = long.with(7, long[8]!).with(8, long[7]!);
  expect(move(swapped)[1]!.left).toEqual([`+${long[8]!.trim()}`, `+${long[7]!.trim()}`]);
});

it("follows a moved block past a bracket git kept in place, up to the first other line", () => {
  const tail = ["  }", "  return finish(steps);", "}"];
  const move = (after: ReadonlyArray<string>) =>
    read(
      readChanges(
        parse(`diff --git a/old.ts b/old.ts
--- a/old.ts
+++ b/old.ts
@@ -1,18 +1,1 @@
${lines("-", long.slice(0, 15))}   }
${lines("-", tail.slice(1))}diff --git a/new.ts b/new.ts
new file mode 100644
--- /dev/null
+++ b/new.ts
@@ -0,0 +1,${15 + after.length} @@
${lines("+", [...long.slice(0, 15), ...after])}`),
      ),
    );
  expect(move(tail)).toEqual([
    { said: ["to new.ts 15", "to new.ts 2"], left: [], real: 0 },
    { said: ["from old.ts 18"], left: [], real: 0 },
  ]);
  const [old, moved] = move(tail.with(1, "  return finish(step);"));
  expect(old!.left).toEqual(["-return finish(steps);", "-}"]);
  expect(moved!.left).toEqual(["+}", "+return finish(step);", "+}"]);
});

it("folds a rename in its own scope and across files that import it", () => {
  const names = change(
    [
      "src/load.ts",
      'const url = "load";\nexport function load(id: string) {\n  return get(url, id);\n}\n\nconst first = load("1");\n',
      'const url = "load";\nexport function fetchItem(id: string) {\n  return get(url, id);\n}\n\nconst first = fetchItem("1");\n',
    ],
    [
      "src/use.ts",
      'import { load } from "./load";\n\nexport const both = [load("1"), load("2")];\n',
      'import { fetchItem } from "./load";\n\nexport const both = [fetchItem("1"), fetchItem("2")];\n',
    ],
    [
      "src/other.ts",
      "const item = load(1);\nconst name = item.load;\n",
      "const item = fetchItem(1);\nconst name = item.fetchItem;\n",
    ],
  );
  const [made, used, other] = read(names);
  expect(made).toMatchObject({ said: ["load>fetchItem 5", "load>fetchItem 5"], left: [], real: 0 });
  expect(used).toMatchObject({ said: ["load>fetchItem 5", "load>fetchItem 5"], left: [], real: 0 });
  // Nothing says that this `load` is the same one.
  expect(other).toMatchObject({ said: [], real: 1 });
});

it.each([
  [
    "another variable with the old name is still there",
    "const data = read();\nshow(data);\n\nfunction list(data) {\n  return data.length;\n}\n",
    "const rows = read();\nshow(rows);\n\nfunction list(data) {\n  return data.length;\n}\n",
  ],
  [
    "the new name was something else before",
    "const low = 1;\nconst high = 2;\nshow(low, high);\n",
    "const high = 1;\nconst low = 2;\nshow(high, low);\n",
  ],
  ["a use swaps to another function", "const top = min(a, b);\n", "const top = max(a, b);\n"],
  ["a call passes its arguments in another order", "move(from, to);\n", "move(to, from);\n"],
  [
    "a text changed along with the name",
    'const kind = "a";\nsend("kind", kind);\n',
    'const type = "a";\nsend("type", type);\n',
  ],
  [
    "a field takes the name of the variable in it",
    "const size = 1;\nsave({ size });\n",
    "const width = 1;\nsave({ width });\n",
  ],
  [
    "a field that only shares the name changed",
    "const size = 1;\nshow(size, box.size);\n",
    "const width = 1;\nshow(width, box.width);\n",
  ],
  [
    "a value changed in the line that gives the name",
    "const limit = 10;\nshow(limit);\n",
    "const most = 20;\nshow(most);\n",
  ],
])("shows the plain lines when %s", (_why, before, after) => {
  const [file] = read(change(["a.ts", before, after]));
  expect(file!.said).toEqual([]);
  expect(file!.real).toBeGreaterThan(0);
});

it("folds what is only spacing or comments, and nothing that only looks like it", () => {
  const only = (path: string, before: string, after: string) => {
    const [file] = read(change([path, before, after]));
    return file!.real === 0 ? file!.said.join() : "plain";
  };
  const wrap = ["call(first, second);\n", "call(\n  first,\n  second,\n);\n"] as const;
  expect({
    broken: only("a.ts", ...wrap),
    indent: only("a.swift", "a()\nb()\n", "a()\n  b()\n"),
    comment: only("a.ts", "// one\nrun(); // now\n", "// two\nrun(); // later\n"),
    pythonEnd: only("a.py", "run()  \n", "run()\n"),
    // None of these are.
    python: only("a.py", "if ok:\n    a()\n    b()\n", "if ok:\n    a()\nb()\n"),
    yaml: only("a.yml", "a:\n  b: 1\n", "a:\nb: 1\n"),
    markdown: only("a.md", "one\ntwo\n", "one  \ntwo\n"),
    text: only("a.ts", 'say("a b");\n', 'say("a  b");\n'),
    template: only("a.ts", "say(`a\n  b`);\n", "say(`a\nb`);\n"),
    swiftLines: only("a.swift", "let a = b\n-c\n", "let a = b -c\n"),
    return: only("a.ts", "return value;\n", "return\nvalue;\n"),
    shownSpace: only("a.tsx", "<b>{a}</b> <i/>\n", "<b>{a}</b><i/>\n"),
    commentedOut: only("a.ts", "check();\nrun();\n", "// check();\nrun();\n"),
    forTools: only("a.ts", "// note\nrun();\n", "// @ts-ignore\nrun();\n"),
    address: only("a.tsx", "<a>https://a.dev</a>\n", "<a>https://b.dev</a>\n"),
    added: only("a.ts", "f(a);\n", "f(a, b);\n"),
  }).toMatchInlineSnapshot(`
    {
      "added": "plain",
      "address": "plain",
      "broken": "spacing 4",
      "comment": "comments 2",
      "commentedOut": "plain",
      "forTools": "plain",
      "indent": "spacing 1",
      "markdown": "plain",
      "python": "plain",
      "pythonEnd": "spacing 1",
      "return": "plain",
      "shownSpace": "plain",
      "swiftLines": "plain",
      "template": "plain",
      "text": "plain",
      "yaml": "plain",
    }
  `);
});

it("folds code that was only put inside something else, but not where that changes it", () => {
  const inside = (path: string) =>
    read(
      change([
        path,
        text(["start();", ...body.map((row) => row.trim())]),
        text(["start();", "if (ready) {", ...body, "}"]),
      ]),
    )[0]!;
  expect(inside("a.ts")).toEqual({ said: ["spacing 14"], left: ["+if (ready) {", "+}"], real: 2 });
  expect(inside("a.py").said).toEqual([]);
});

it("says what a function takes and gives back", () => {
  const signature = (path: string, before: string, after: string) =>
    change([path, before, after])[0]!.signatures.map(({ row: _row, ...told }) =>
      Object.fromEntries(
        Object.entries(told).filter(
          ([, value]) => value && (value as { length?: number }).length !== 0,
        ),
      ),
    );
  expect({
    added: signature(
      "a.ts",
      "export function find(query: string): Item[] {\n  go();\n}\n",
      "export function find(\n  query: string,\n  limit = 10,\n): Item | null {\n  go();\n}\n",
    ),
    order: signature("a.ts", "function f(a: A, b: B) {\n}\n", "function f(b: B, a: A) {\n}\n"),
    props: signature(
      "a.tsx",
      "export function Row({ item }: Props) {\n}\n",
      "export function Row({ item, onOpen }: Props) {\n}\n",
    ),
    python: signature("a.py", "def f(self, a, b=1):\n", "def f(self, a, b=2) -> int:\n"),
    rust: signature(
      "a.rs",
      "pub fn f(&self, a: u8) -> u8 {\n}\n",
      "pub fn f(&self, a: u16) -> u16 {\n}\n",
    ),
    swift: signature(
      "a.swift",
      "func f(at spot: Int) {\n}\n",
      "func f(at spot: Int, by step: Int) {\n}\n",
    ),
    call: signature("a.ts", "run(a);\n", "run(b);\n"),
    two: signature("a.ts", "f(a) {\n}\nf(b) {\n}\n", "f(a) {\n}\nf(c) {\n}\n"),
  }).toMatchInlineSnapshot(`
    {
      "added": [
        {
          "added": [
            "limit",
          ],
          "gives": {
            "from": "Item[]",
            "to": "Item | null",
          },
          "name": "find",
        },
      ],
      "call": [],
      "order": [
        {
          "name": "f",
          "reordered": true,
        },
      ],
      "props": [
        {
          "added": [
            "onOpen",
          ],
          "name": "Row",
        },
      ],
      "python": [
        {
          "altered": [
            "b",
          ],
          "name": "f",
        },
      ],
      "rust": [
        {
          "altered": [
            "a",
          ],
          "gives": {
            "from": "u8",
            "to": "u16",
          },
          "name": "f",
        },
      ],
      "swift": [
        {
          "added": [
            "by",
          ],
          "name": "f",
        },
      ],
      "two": [],
    }
  `);
});

it("names the files a file was split into", () => {
  const other = long.map((row) => row.replace("prepare", "finish"));
  const [server] = change(
    ["server.ts", text([...long, ...other]), ""],
    ["run.ts", "", text(long)],
    ["finish.ts", "", text(other)],
  );
  expect(server!.splitInto).toEqual(["run.ts", "finish.ts"]);
  expect(server!.realChanges).toBe(0);
});

it("reads on when a hunk starts in the middle of a note", () => {
  const [read] = readChanges(
    parse(`diff --git a/totals.js b/totals.js
--- a/totals.js
+++ b/totals.js
@@ -10,13 +10,17 @@
  * The dearest line of an order.
  */
 export function largest(items) {
-  return Math.max(...items.map(lineTotal)) / 100;
+  return Math.max(...items.map(centsOfLine)) / 100;
 }
 
-function lineTotal(item) {
+function centsOfLine(item) {
   return Math.round(item.price * 100);
 }
 
-export function withTax(items, percent) { return total(items) * percent; }
+export function withTax(items, percent, rounding = 2) {
+  const taxed = total(items) * percent;
+  return Number(taxed.toFixed(rounding));
+}
+
 export const last = 1;
`),
  );
  expect(read!.runs.map(({ what }) => what)).toEqual(
    Array.from({ length: 2 }, () => ({
      kind: "renamed",
      names: [{ from: "lineTotal", to: "centsOfLine", places: 2 }],
    })),
  );
  expect(read!.signatures).toMatchObject([{ name: "withTax", added: ["rounding"], gives: null }]);
});
