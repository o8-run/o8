import { expect, it } from "@effect/vitest";
import { CommandId, ProjectId } from "@oper8/contracts/baseSchemas";
import type { O8CodeMapView } from "@oper8/contracts/o8CodeMap";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import { makeMcpTestBaseLayer } from "../../testkit/McpToolkitSupport.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import * as WorkspaceEntries from "../workspace/WorkspaceEntries.ts";
import { firstSentence, readFacts } from "./codeFacts.ts";
import * as CodeMapService from "./CodeMapService.ts";

const projectId = ProjectId.make("project:recipes");
const at = "2026-01-05T10:00:00.000Z";

const FILES: Readonly<Record<string, string>> = {
  "README.md": "# Recipes\n\n- `web` - What people see\n- `api` - Keeps the recipes\n",
  ".gitignore": "built\n",
  "built/bundle.js": "generated();\n".repeat(500),
  "web/src/main.ts": 'import { list } from "./pages/list";\n',
  "web/src/pages/list.ts": 'import { ask } from "@recipes/client";\n',
  "web/src/pages/list.test.ts": 'import { list } from "./list";\n',
  "client/package.json": '{"name":"@recipes/client"}',
  "client/src/index.ts": "export const ask = 1;\n",
  "api/app.py": "from recipes import store\n",
  "api/recipes/__init__.py": "",
  "api/recipes/store.py": "x = 1\n",
  "tool/go.mod": "module example.com/tool\n",
  "tool/main.go": 'package main\n\nimport "example.com/tool/print"\n',
  "tool/print/print.go": "package print\n",
  "core/Cargo.toml": '[package]\nname = "core-parts"\n',
  "core/src/lib.rs": "pub mod weigh;\n",
  "core/src/weigh.rs": "pub fn weigh() {}\n",
  "app/One.swift": "struct One { let other: OtherThing }\n",
  "phone/Two.swift": "struct OtherThing {}\n",
};

it.live("maps a project, keeps its layout over a restart, and marks the part a chat works on", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const vcs = yield* VcsProcess.VcsProcess;
    const sql = yield* SqlClient.SqlClient;
    const root = yield* fs.makeTempDirectoryScoped({ prefix: "o8-code-map-" });
    const write = Effect.fnUntraced(function* (file: string, text: string) {
      yield* fs.makeDirectory(path.dirname(path.join(root, file)), { recursive: true });
      yield* fs.writeFileString(path.join(root, file), text);
    });
    yield* Effect.forEach(Object.entries(FILES), ([file, text]) => write(file, text));
    const git = (...args: ReadonlyArray<string>) =>
      vcs.run({ operation: "test", command: "git", args, cwd: root });
    yield* git("init");
    yield* git("add", ".");

    const projects = yield* ProjectService.ProjectService;
    yield* projects.create({
      commandId: CommandId.make("command:recipes"),
      projectId,
      title: "Recipes",
      workspaceRoot: root,
    });
    const look =
      (service: CodeMapService.CodeMapService["Service"], folder: string) =>
      (until: (view: O8CodeMapView) => boolean) =>
        service.subscribe({ projectId, path: folder }).pipe(
          Stream.filter((view) => !view.reading && until(view)),
          Stream.runHead,
          Effect.map(Option.getOrThrow),
        );
    const parts = (view: O8CodeMapView) => view.areas.flatMap((area) => area.parts);
    const place = { x: 5, y: 6, w: 200, h: 90, area: null };

    yield* Effect.gen(function* () {
      const service = yield* CodeMapService.CodeMapService;
      const view = yield* look(service, "")(() => true);
      expect(
        parts(view)
          .map(({ path }) => path)
          .toSorted(),
      ).toEqual(["api", "app", "client", "core", "phone", "tool", "web"]);
      expect(parts(view).find((part) => part.path === "api")?.about).toBe("Keeps the recipes");
      expect(view.links).toEqual(
        expect.arrayContaining([
          { from: "web", to: "client", files: 1 },
          { from: "app", to: "phone", files: 1 },
        ]),
      );
      const uses = Effect.fnUntraced(function* (folder: string) {
        const { links } = yield* look(service, folder)(() => true);
        return links.map(({ from, to }) => `${from} > ${to}`);
      });
      expect(yield* uses("api")).toEqual(["api/app.py > api/recipes"]);
      expect(yield* uses("tool")).toEqual(["tool/main.go > tool/print"]);
      expect(yield* uses("core")).toEqual(["core/src/lib.rs > core/src/weigh.rs"]);
      // The test counts with the file it tests.
      const pages = yield* look(service, "web/src/pages")(() => true);
      expect(parts(pages)).toMatchObject([{ name: "list.ts", files: 2 }]);

      yield* service.change({
        projectId,
        change: { _tag: "place", path: "", places: { web: place } },
      });
      yield* service.change({ projectId, change: { _tag: "rename", path: "web", name: "Site" } });
    }).pipe(Effect.provide(Layer.fresh(CodeMapService.layer)));

    yield* write("client/src/index.ts", 'import "../../api/recipes/store.py";\n');
    yield* write("jobs/clean.ts", "export {};\n");
    yield* sql`INSERT INTO orchestration_v2_projection_threads ${sql.insert({
      thread_id: "thread:one",
      project_id: projectId,
      title: "Fix the list",
      default_provider: "claudeAgent",
      runtime_mode: "auto",
      interaction_mode: "default",
      created_at: at,
      updated_at: at,
      payload_json: JSON.stringify({ worktreePath: "/copies/one" }),
    })}`;
    yield* sql`INSERT INTO orchestration_v2_projection_runs ${sql.insert({
      run_id: "run:one",
      thread_id: "thread:one",
      ordinal: 1,
      provider: "claudeAgent",
      status: "running",
      requested_at: at,
      payload_json: "{}",
    })}`;
    yield* sql`INSERT INTO orchestration_v2_projection_turn_items ${sql.insert({
      turn_item_id: "item:one",
      thread_id: "thread:one",
      run_id: "run:one",
      ordinal: 1,
      type: "file_change",
      status: "completed",
      updated_at: at,
      payload_json: JSON.stringify({ fileName: "/copies/one/web/src/pages/list.ts" }),
    })}`;

    yield* Effect.gen(function* () {
      const service = yield* CodeMapService.CodeMapService;
      const view = yield* look(
        service,
        "",
      )((one) => parts(one).some((part) => part.path === "jobs"));
      expect(view.links).toContainEqual({ from: "client", to: "api", files: 1 });
      expect(view.arrangement).toEqual({
        places: { web: place },
        names: { web: "Site" },
        tucked: [],
      });
      expect(view.workers).toMatchObject([
        { title: "Fix the list", parts: ["web", "web/src/pages/list.ts"] },
      ]);
    }).pipe(Effect.provide(Layer.fresh(CodeMapService.layer)));
  }).pipe(
    Effect.scoped,
    Effect.provide(
      WorkspaceEntries.layer.pipe(
        Layer.provideMerge(makeMcpTestBaseLayer({ prefix: "o8-code-map-test-" })),
      ),
    ),
  ),
);

it("reads what a file uses, and a file made to never end", () => {
  const uses = (path: string, text: string) => readFacts(path, text).uses;
  expect(uses("a.ts", `import { a } from "./a";\nconst b = require( "b" );`)).toEqual(["./a", "b"]);
  expect(uses("a.py", "from . import (one,\n  two)\nimport os, sys as s\n")).toEqual([
    ".one",
    ".two",
    ".",
    "os",
    "sys",
  ]);
  expect(uses("a.go", `import (\n  "fmt"\n  x "net/http"\n)\n`)).toEqual(["fmt", "net/http"]);
  expect(uses("a.rs", "mod b;\npub use a::{self, b as c, d::{e, f::*}};\n")).toEqual([
    "self::b",
    "a",
    "a::b",
    "a::d::e",
    "a::d::f",
  ]);
  const long = 500_000;
  uses("a.ts", `from${" ".repeat(long)}`.repeat(2));
  uses("a.py", `from a import (${"b".repeat(long)}\n`.repeat(2));
  uses("a.swift", `${"@a ".repeat(long / 3)}\n`.repeat(2));
  expect(uses("a.rs", `use ${"a".repeat(long)}::{${"b,".repeat(long / 2)}};`)).toEqual([]);
  expect(uses("a.rs", `use ${"a::{".repeat(3_000)}b${"}".repeat(3_000)};`)).toEqual([]);
  readFacts("a.ts", `/** ${"<".repeat(long)} */`);
  firstSentence("<".repeat(long));
});
