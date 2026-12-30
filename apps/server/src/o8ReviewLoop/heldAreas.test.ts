import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as ServerConfig from "../config.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import { areasHeld, heldByName, isUnder } from "./heldAreas.ts";
import { readChange } from "./pullRequestChange.ts";

const EVERYTHING = { off: [], paths: [] };

const heldName = (path: string) => heldByName([path], EVERYTHING);

const TOTALS_TEST = `test("adds up", () => {
  expect(total([1, 2])).toBe(3);
});

test("should fit in a box", () => {
  expect(total([])).toBe(0);
});
`;

const BEFORE = {
  "README.md": "# Shop\n",
  "package.json": '{\n  "version": "1.0.0",\n  "scripts": {\n    "test": "vitest"\n  }\n}\n',
  "src/totals.ts": "export const total = 1;\n",
  "src/totals.test.ts": TOTALS_TEST,
};

/** Why each change to the same small project waits, or null; a null file is one it deletes. */
const heldFor = (
  changes: ReadonlyArray<Record<string, string | null>>,
  settings: { off: ReadonlyArray<string>; paths: ReadonlyArray<string> } = EVERYTHING,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const git = yield* GitVcsDriver.GitVcsDriver;
    const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "o8-held-" });
    const run = (...args: ReadonlyArray<string>) =>
      git.execute({
        operation: "test",
        cwd,
        args: ["-c", "user.name=t", "-c", "user.email=t@t", ...args],
      });
    const commit = Effect.fnUntraced(function* (files: Record<string, string | null>) {
      for (const [name, text] of Object.entries(files)) {
        const file = path.join(cwd, name);
        if (text === null) {
          yield* fs.remove(file);
          continue;
        }
        yield* fs.makeDirectory(path.dirname(file), { recursive: true });
        yield* fs.writeFileString(file, text);
      }
      yield* run("add", "-A");
      yield* run("commit", "-qm", "change");
    });
    yield* run("init", "-q", "-b", "main");
    yield* commit(BEFORE);
    return yield* Effect.forEach(changes, (files) =>
      Effect.gen(function* () {
        yield* run("checkout", "-q", "--detach", "main");
        yield* commit(files);
        const headSha = (yield* run("rev-parse", "HEAD")).stdout.trim();
        const change = yield* readChange({ git, cwd, baseBranch: "main", headSha });
        return yield* areasHeld(change, settings);
      }),
    );
  }).pipe(
    Effect.scoped,
    Effect.provide(
      GitVcsDriver.layer.pipe(
        Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "o8-held-state-" })),
        Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
      ),
    ),
  );

describe("what always waits for the owner", () => {
  it("knows an area by the names of its files, and leaves ordinary files alone", () => {
    for (const path of [
      "src/lib/auth/session.ts",
      "app/LoginForm.tsx",
      ".env.example",
      "app/docs/login/route.ts",
    ])
      expect(heldName(path)).toBe(
        `It changes sign-in or permissions (${path}), so it waits for you.`,
      );
    for (const path of ["src/stripe/webhook.ts", "app/checkout/page.tsx"])
      expect(heldName(path)).toContain("It changes payments");
    for (const path of ["prisma/schema.prisma", "db/migrate/001_users.rb", "src/db/index.ts"])
      expect(heldName(path)).toContain("It changes the database");
    for (const path of [
      ".github/workflows/ci.yml",
      "Dockerfile",
      "vercel.json",
      "scripts/deploy.sh",
      ".npmrc",
      "crates/a/.cargo/config.toml",
    ])
      expect(heldName(path)).toContain("how the project is released or deployed");
    for (const path of [
      "src/authors/AuthorCard.tsx",
      "src/totals.ts",
      "src/components/Button.tsx",
      "src/tokenizer.ts",
      "docs/payments.md",
      "src/i18n/translations/checkout.ts",
      "public/login.png",
      "src/lib/release-notes-view.tsx",
      "package.json",
    ])
      expect(heldName(path)).toBeNull();
  });

  it("holds settings that make an agent run commands or skip its questions", () => {
    for (const path of [
      ".claude/settings.json",
      "apps/web/.claude/settings.local.json",
      ".claude/hooks/start.md",
      ".mcp.json",
      ".codex/config.toml",
      ".cursor/mcp.json",
      ".cursor/hooks.json",
    ])
      expect(heldName(path)).toContain("It changes sign-in or permissions");
    for (const path of [".claude/skills/notes/SKILL.md", "src/mcp.json"])
      expect(heldName(path)).toBeNull();
  });

  it("reads the files and folders the owner adds", () => {
    for (const [written, path, covered] of [
      ["src/emails", "src/emails/welcome.tsx", true],
      ["./src/emails/", "src/emails/deep/welcome.tsx", true],
      ["src/emails", "src/emails-old/welcome.tsx", false],
      ["src/emails", "apps/web/src/emails/welcome.tsx", false],
      ["emails", "apps/web/src/emails/welcome.tsx", true],
      ["Pricing.ts", "src/pricing.ts", true],
      ["*.csv", "data/prices.csv", true],
      ["src/**/rates.ts", "src/a/b/rates.ts", true],
      ["src/*.ts", "src/a/b.ts", false],
      ["  /  ", "src/a.ts", false],
    ] as const)
      expect([written, path, isUnder(written, path)]).toEqual([written, path, covered]);
  });

  it.live("lets an ordinary change through, tests included", () =>
    Effect.gen(function* () {
      expect(
        yield* heldFor([
          { "src/totals.ts": "export const total = 2;\n", "README.md": "# Shop\n\nTotals.\n" },
          {
            "src/totals.test.ts": `${TOTALS_TEST}\ntest("should skip nothing", () => {});\n`,
            "src/new.test.ts": 'it("works", () => {});\n',
          },
          { "src/totals.test.ts": null, "src/sums.test.ts": TOTALS_TEST },
          {
            "package.json": BEFORE["package.json"].replace(
              "{\n",
              '{\n  "description": "A shop",\n',
            ),
          },
        ]),
      ).toEqual([null, null, null, null]);
    }),
  );

  it.live("reads what a change does in a file whose name says nothing", () =>
    Effect.gen(function* () {
      const [signIn, payments, database, release] = yield* heldFor([
        { "src/totals.ts": "export const user = jwt.verify(cookie, key);\n" },
        { "src/totals.ts": "await stripe.refunds.create({ charge });\n" },
        { "src/totals.ts": 'await run("ALTER TABLE orders ADD tip INTEGER");\n' },
        { "package.json": BEFORE["package.json"].replace("1.0.0", "1.1.0") },
      ]);
      expect(signIn).toBe(
        "It changes sign-in or permissions (src/totals.ts), so it waits for you.",
      );
      expect(payments).toContain("payments (src/totals.ts)");
      expect(database).toContain("the database (src/totals.ts)");
      expect(release).toContain("released or deployed (package.json)");
    }),
  );

  it.live("holds tests that are deleted, taken out or switched off", () =>
    Effect.gen(function* () {
      const [deleted, takenOut, skipped, script] = yield* heldFor([
        { "src/totals.test.ts": null },
        { "src/totals.test.ts": TOTALS_TEST.slice(0, TOTALS_TEST.indexOf("\n\n")) },
        { "src/totals.test.ts": TOTALS_TEST.replace('test("adds', 'test.skip("adds') },
        { "package.json": BEFORE["package.json"].replace("vitest", "true") },
      ]);
      expect(deleted).toBe("It deletes tests (src/totals.test.ts), so it waits for you.");
      expect(takenOut).toBe("It takes out tests (src/totals.test.ts), so it waits for you.");
      expect(skipped).toBe("It switches off tests (src/totals.test.ts), so it waits for you.");
      expect(script).toBe("It changes which tests run (package.json), so it waits for you.");
    }),
  );

  it.live("holds what is written so that a search by line would miss it", () =>
    Effect.gen(function* () {
      const nul = String.fromCharCode(0);
      const [install, script, moved, stray, text] = yield* heldFor([
        { "package.json": '{"version":"1.0.0","scripts":{"test":"vitest","postinstall":"x"}}' },
        { "package.json": '{"version":"1.0.0","scripts":{"test":"true"}}' },
        { "package.json": '{"version":"1.0.0","scripts":{"lint":"oxlint","test":"vitest"}}' },
        { "src/totals.ts": `// ${nul}\nexport const ok = await bcrypt.compare(a, b);\n` },
        { "src/i18n/en.ts": "export const ok = await stripe.refunds.create(all);\n" },
      ]);
      expect(install).toContain("released or deployed (package.json)");
      expect(script).toContain("which tests run (package.json)");
      expect(moved).toBeNull();
      expect(stray).toContain("sign-in or permissions (src/totals.ts)");
      expect(text).toContain("payments (src/i18n/en.ts)");
    }),
  );

  it.live("follows the owner's switches and paths", () =>
    Effect.gen(function* () {
      expect(
        yield* heldFor(
          [
            { "src/totals.test.ts": null },
            { "src/auth.ts": "export const user = 1;\n" },
            { "src/totals.ts": "export const total = 2;\n" },
          ],
          { off: ["tests", "sign-in"], paths: ["src/totals.ts"] },
        ),
      ).toEqual([
        null,
        null,
        "It changes src/totals.ts, which you asked to see first, so it waits for you.",
      ]);
    }),
  );
});
