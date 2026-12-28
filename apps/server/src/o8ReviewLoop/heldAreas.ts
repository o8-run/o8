/**
 * Which parts of a project a change touches that its owner wants to see first, even where the loop
 * merges on its own. It would rather hold one change too many than miss one.
 *
 * Looking at tests that are deleted or switched off comes from o8 Classic:
 * https://github.com/o8-run/o8/blob/main/scripts/ci/flag-test-deletions.mjs
 */
import type { O8HeldArea } from "@oper8/contracts/o8ReviewLoop";
import * as Effect from "effect/Effect";

import type { PullRequestChange } from "./pullRequestChange.ts";

/** Text, pictures, styles and lock files say what the code does, but do none of it. */
const NOT_CODE =
  /\.(?:mdx?|txt|rst|adoc|png|jpe?g|gif|svg|webp|avif|ico|icns|woff2?|ttf|otf|mp[34]|mov|webm|wav|pdf|css|scss|sass|less|po|pot|strings|xliff|lock|lockb|snap|map)$|(?:^|\/)(?:package-lock\.json|pnpm-lock\.yaml|go\.sum|LICENSE|CHANGELOG)$|(?:^|\/)(?:locales?|i18n|translations|docs)\//i;

const TEST_FILE =
  /\.(?:test|spec|cy|e2e)\.[cm]?[jt]sx?$|(?:^|\/)test_[^/]+\.py$|_(?:test|spec)s?\.(?:py|go|rb|rs|exs?|dart|c|cc|cpp)$|(?:Test|Tests|Spec|IT)\.(?:java|kt|kts|scala|groovy|cs|php|swift|m)$|(?:^|\/)(?:__tests__|tests?|spec|specs|e2e|cypress)\/(?:.+\/)?[^/]+\.(?:[cm]?[jt]sx?|py|rb|rs|php|go|java|kt|swift|cs|exs?|dart|sh|bats|sql|feature)$/;

export const isTest = (path: string) => TEST_FILE.test(path);

/** `src/authTokens/LogIn-form.tsx` as `src auth tokens log in form tsx`, each word between spaces. */
const wordsOf = (path: string) =>
  ` ${path
    .replaceAll(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replaceAll(/([A-Z])([A-Z][a-z])/g, "$1 $2")
    .replaceAll(/[^A-Za-z0-9]+/g, " ")
    .toLowerCase()
    .trim()} `;

interface Area {
  /** Finishes the sentence "It changes …". */
  readonly name: string;
  readonly touches: (path: string) => boolean;
  /**
   * An extended regular expression for the lines of a change to a file whose name says nothing.
   * Git reads it, so it keeps to what every machine's Git understands.
   */
  readonly lines: string;
}

const SIGN_IN_WORDS =
  / (?:auth|authn|authz|oauth2?|oidc|saml|sso|jwt|jwks|csrf|mfa|totp|2fa|otp|passkeys?|webauthn|passwords?|passwd|credentials?|secrets?|permissions?|rbac|acl|roles?|authenticat(?:e|es|ed|ion|or)|authoriz(?:e|es|ed|ation|er)|login|logins|logout|signin|signup|signout|(?:log|sign) (?:in|out|up)|access control|sessions controller|session (?:cookie|token|store)|(?:access|refresh|api|auth) (?:tokens?|keys?)|polic(?:y|ies) (?:rb|py)) /;
const PAYMENT_WORDS =
  / (?:payments?|billing|payouts?|paywalls?|refunds?|invoices?|invoicing|stripe|paypal|braintree|paddle|adyen|klarna|razorpay|lemon ?squeezy|revenue ?cat|storekit|in app purchases?|purchases?|checkout (?:form|page|session|button|api|service|controller|route|success)|(?:subscription|billing|pricing) (?:plans?|tiers?)|price ids?) /;
/** Words that mean something else too, so only a file or folder of exactly that name counts. */
const PAYMENT_NAMES = /(?:^|\/)(?:checkouts?|subscriptions?|pricing)(?:\.\w+)?(?:\/|$)/i;
const DATABASE_WORDS =
  / (?:migrations?|migrate|migrator|db|databases?|prisma|drizzle|alembic|knexfile|typeorm|sequelize|supabase|firestore|liquibase|flyway) /;
const DATABASE_FILES =
  /\.(?:sql|prisma|dbml)$|(?:^|\/)schema\.(?:rb|py|ts|js)$|(?:^|\/)models\.py$|\.entity\.ts$/i;
const RELEASE_FILES = new RegExp(
  [
    String.raw`(?:^|/)\.(?:github/(?:workflows|actions)|circleci|buildkite|woodpecker|depot)/`,
    String.raw`(?:^|/)(?:\.gitlab-ci|\.travis|\.drone|appveyor|azure-pipelines|bitbucket-pipelines|cloudbuild|buildspec|codemagic)[^/]*\.ya?ml$`,
    String.raw`(?:^|/)(?:Jenkinsfile|Procfile|Caddyfile|Dockerfile|Containerfile|CODEOWNERS)(?:\.[\w-]+)?$|\.Dockerfile$`,
    String.raw`(?:^|/)(?:docker-)?compose[\w.-]*\.ya?ml$`,
    String.raw`(?:^|/)(?:vercel|netlify|fly|render|railway|wrangler|serverless|amplify|firebase|eas|app|captain-definition|apprunner|heroku|nixpacks)\.(?:json|jsonc|toml|ya?ml)$`,
    String.raw`(?:^|/)(?:\.goreleaser|\.releaserc|release\.config|release-please-config|electron-builder|forge\.config|app\.config|tauri\.conf|nginx)[^/]*$`,
    String.raw`(?:^|/)(?:\.changeset/config\.json|\.npmrc|Info\.plist|AndroidManifest\.xml|appcast\.xml)$`,
    String.raw`\.(?:tf|tfvars|entitlements|mobileprovision)$|(?:^|/)[^/]+\.gradle(?:\.kts)?$`,
    String.raw`(?:^|/)(?:k8s|kubernetes|helm|terraform|ansible|pulumi|infra|deploy|deployments?|fastlane)/|^infrastructure/`,
  ].join("|"),
  "i",
);
const RELEASE_SCRIPT = /(?:^|\/)(?:scripts?|bin|tools?|ci|build)\/|^[^/]+$/i;
const RELEASE_WORDS =
  / (?:deploy|deployment|release|releases|publish|notarize|codesign|sign|rollback) /;

const code = (path: string) => !NOT_CODE.test(path) && !isTest(path);

/** Project files an agent's app reads to run commands, start servers or stop asking first. */
const AGENT_SETUP =
  /(?:^|\/)(?:\.claude\/(?:settings(?:\.local)?\.json$|hooks\/)|\.mcp\.json$|\.codex\/config\.toml$|\.cursor\/(?:(?:mcp|hooks)\.json$|hooks\/)|opencode\.jsonc?$)/;

const AREAS: Record<Exclude<O8HeldArea, "tests">, Area> = {
  "sign-in": {
    name: "sign-in or permissions",
    touches: (path) =>
      /(?:^|\/)\.env(?:\.|$)|(?:^|\/)(?:firestore|storage|database)\.rules(?:\.json)?$/.test(
        path,
      ) ||
      AGENT_SETUP.test(path) ||
      (code(path) && SIGN_IN_WORDS.test(wordsOf(path))),
    lines:
      "jwt\\.(sign|verify)|jsonwebtoken|bcrypt|argon2|(hash|verify|check|compare|reset)_?[Pp]assword|[Ss]ign[Ii]nWith|[Gg]etServerSession\\(|passport\\.|[Hh]ttp_?[Oo]nly|[Ss]ame_?[Ss]ite|[Rr]equire_?(Auth|User|Admin|Role|Login|auth|user|admin|role|login)|[Hh]as_?(Permission|Role|permission|role)|[Ii]s_?(Admin|admin|Authenticated|authenticated)|login_required|permission_classes|CREATE POLICY|ROW LEVEL SECURITY",
  },
  payments: {
    name: "payments",
    touches: (path) =>
      code(path) && (PAYMENT_WORDS.test(wordsOf(path)) || PAYMENT_NAMES.test(path)),
    lines:
      "[Ss]tripe[.(]|[Pp]ayment_?[Ii]ntent|checkout\\.sessions|[Pp]ay[Pp]al|[Bb]raintree|[Ll]emon_?[Ss]queezy|[Pp]addle\\.|[Rr]azorpay|(create|issue|process)_?[Rr]efund|unit_amount",
  },
  database: {
    name: "the database",
    touches: (path) =>
      !isTest(path) &&
      (DATABASE_FILES.test(path) || (code(path) && DATABASE_WORDS.test(wordsOf(path)))),
    lines:
      "(CREATE|ALTER|DROP|create|alter|drop) (UNIQUE |unique |TEMP |temp )?(TABLE|INDEX|TRIGGER|VIEW|SCHEMA|DATABASE|COLUMN|TYPE|table|index|trigger|view|schema|database|column)|TRUNCATE |(create|drop|alter|rename)_table|(add|remove|drop|rename|change)_column|(create|drop|alter)Table\\(|(pg|mysql|sqlite)Table\\(",
  },
  release: {
    name: "how the project is released or deployed",
    touches: (path) =>
      (RELEASE_FILES.test(path) && !/\.mdx?$/i.test(path)) ||
      (code(path) && RELEASE_SCRIPT.test(path) && RELEASE_WORDS.test(wordsOf(path))),
    lines: "",
  },
};

/** What a `package.json` says about its own release, and what installing it runs. */
const RELEASE_LINES =
  '^[[:space:]]*"(version|publishConfig|prepare|(pre|post)?(install|deploy|release|publish|version)[A-Za-z:_-]*)"[[:space:]]*:';
const TEST_LINES = '^[[:space:]]*"(pre|post)?test[A-Za-z0-9:_-]*"[[:space:]]*:';

/** Settings that decide which tests run at all. */
const TEST_SETUP =
  /(?:^|\/)(?:(?:vitest|jest|playwright|cypress|karma|ava)\.(?:config|workspace|setup)[^/]*|\.mocharc[^/]*|pytest\.ini|tox\.ini|conftest\.py|phpunit\.xml[^/]*|\.rspec)$/;

/** One line that starts a test, in the languages people write them in. A commented-out one is none. */
const TEST_STARTS = [
  "(it|test|specify|scenario)(\\.[A-Za-z]+)*([(`]| [\"'])",
  "(async )?def test_",
  "func (\\([^)]*\\) )?[Tt]est",
  "(public )?function test",
  "#\\[([a-z_]+::)*test",
  "@(Parameterized)?Test",
  "\\[(Fact|Theory|Test|TestMethod|TestCase)",
]
  .map((start) => `^[[:space:]]*${start}`)
  .join("|");
/** Ways to leave a test in its file and keep it from running, or keep all the others from it. */
const TEST_STOPS = [
  "(it|test|describe|suite|context)(\\.[A-Za-z]+)*\\.(skip|skipIf|todo|fixme|fails|only)[^A-Za-z]",
  "(^|[^A-Za-z0-9_.])((xit|xtest|xdescribe|xcontext)[ (]|(fit|fdescribe|fcontext)\\()",
  "@?(pytest\\.(mark\\.)?|unittest\\.)(skip|xfail)",
  "[^A-Za-z]t\\.Skip",
  "@(Disabled|Ignore)([^A-Za-z]|$)",
  "#\\[ignore",
  "XCTSkip",
  "markTestSkipped",
  '\\[Ignore|Skip *= *"',
].join("|");

/** Whether a path the owner wrote covers a file: a file, a folder, a name anywhere, or a `*`. */
export const isUnder = (written: string, path: string): boolean => {
  const wanted = written
    .trim()
    .replaceAll("\\", "/")
    .replace(/^(?:\.?\/)+/, "")
    .replace(/\/+$/, "")
    .toLowerCase();
  if (wanted === "") return false;
  const pattern = wanted
    .split(/(\*+\/?)/)
    .map((piece) =>
      piece.startsWith("**")
        ? ".*"
        : piece.startsWith("*")
          ? `[^/]*${piece.endsWith("/") ? "/" : ""}`
          : piece.replaceAll(/[.+?^${}()|[\]\\]/g, String.raw`\$&`),
    )
    .join("");
  const anywhere = wanted.includes("/") ? "^" : "(?:^|/)";
  return new RegExp(`${anywhere}${pattern}(?:/|$)`).test(path.toLowerCase());
};

const areasIn = (off: ReadonlyArray<string>) =>
  (Object.keys(AREAS) as Array<keyof typeof AREAS>)
    .filter((area) => !off.includes(area))
    .map((area) => ({ area, ...AREAS[area] }));

const named = ([first, ...others]: ReadonlyArray<string>) =>
  others.length === 0 ? first! : `${first!} and ${others.length} more`;
const changes = (what: string, paths: ReadonlyArray<string>) =>
  `It changes ${what} (${named(paths)}), so it waits for you.`;

/** What the names of the changed files say on their own. */
export const heldByName = (
  paths: ReadonlyArray<string>,
  settings: { readonly off: ReadonlyArray<string>; readonly paths: ReadonlyArray<string> },
): string | null => {
  const asked = paths.filter((path) => settings.paths.some((written) => isUnder(written, path)));
  if (asked.length > 0)
    return `It changes ${named(asked)}, which you asked to see first, so it waits for you.`;
  for (const { name, touches } of areasIn(settings.off)) {
    const touched = paths.filter(touches);
    if (touched.length > 0) return changes(name, touched);
  }
  return null;
};

interface ChangedFile {
  /** Where it was, or null for a new one. */
  readonly from: string | null;
  /** Where it is, or null for a deleted one. */
  readonly to: string | null;
}

/** Reads `git diff --name-status -z -M`. */
export const readNameStatus = (output: string): ReadonlyArray<ChangedFile> => {
  const fields = output.split("\0");
  const files: Array<ChangedFile> = [];
  for (let at = 0; at + 1 < fields.length; at += 2) {
    const [status, path] = [fields[at]!, fields[at + 1]!];
    if (status.startsWith("R") || status.startsWith("C")) {
      files.push({ from: status.startsWith("R") ? path : null, to: fields[at + 2]! });
      at += 1;
    } else
      files.push({
        from: status === "A" ? null : path,
        to: status === "D" ? null : path,
      });
  }
  return files;
};

const UNREAD =
  "What it changes could not be compared with the branch it goes into, so it waits for you.";

/** Pages for people, where a project keeps them. A `.md` elsewhere may be a prompt or a web page. */
const DOCUMENT =
  /^(?:.+\/)?docs?\/.+\.(?:md|rst|adoc|png|jpe?g|gif|webp|avif|pdf)$|^[^/]+\.(?:md|rst|adoc)$/i;
/** What agents read as orders, wherever it is. */
const FOR_AGENTS = /(?:^|\/)(?:agents|claude|gemini|skill)[^/]*\.md$|(?:^|\/)\./i;

/** Whether the pull request changes nothing but documents, which no test could say anything about. */
export const onlyDocuments = Effect.fn("O8ReviewLoop.onlyDocuments")(function* (
  change: PullRequestChange | null,
) {
  if (change === null) return false;
  const { read, from, headSha } = change;
  const files = readNameStatus((yield* read(["diff", "--name-status", "-z", from, headSha])) ?? "");
  const paths = files.flatMap(({ from, to }) => [from, to]).filter((path) => path !== null);
  return paths.length > 0 && paths.every((path) => DOCUMENT.test(path) && !FOR_AGENTS.test(path));
});

/** Why what the pull request touches keeps it waiting for the owner, or null when it does not. */
export const areasHeld = Effect.fn("O8ReviewLoop.areasHeld")(function* (
  change: PullRequestChange | null,
  settings: { readonly off: ReadonlyArray<string>; readonly paths: ReadonlyArray<string> },
) {
  if (change === null) return UNREAD;
  const { read, from, headSha } = change;
  const status = yield* read(["diff", "--name-status", "-z", "-M", from, headSha]);
  if (status === null) return UNREAD;
  const files = readNameStatus(status);
  const paths = [...new Set(files.flatMap(({ from, to }) => [from, to]))].filter(
    (path) => path !== null,
  );
  const byName = heldByName(paths, settings);
  if (byName !== null) return byName;

  /** The files in which a line that `pattern` matches was added or taken away. */
  const withLines = (pattern: string, where: ReadonlyArray<string>) =>
    read(
      ["diff", "--name-only", "--no-renames", "-z", `-G${pattern}`, from, headSha, "--"].concat(
        where,
      ),
    ).pipe(Effect.map((found) => found?.split("\0").filter(Boolean) ?? null));
  for (const { area, name, lines } of areasIn(settings.off)) {
    const found =
      area === "release"
        ? yield* withLines(RELEASE_LINES, [":(glob)**/package.json"])
        : yield* withLines(lines, []);
    if (found === null) return UNREAD;
    const touched = area === "release" ? found : found.filter(code);
    if (touched.length > 0) return changes(name, touched);
  }
  if (settings.off.includes("tests")) return null;

  const setup = paths.filter((path) => TEST_SETUP.test(path));
  const scripts = yield* withLines(TEST_LINES, [":(glob)**/package.json"]);
  if (scripts === null) return UNREAD;
  if (setup.length + scripts.length > 0) return changes("which tests run", [...setup, ...scripts]);
  const deleted = files.flatMap(({ from, to }) =>
    from !== null && isTest(from) && (to === null || !isTest(to)) ? [from] : [],
  );
  if (deleted.length > 0) return `It deletes tests (${named(deleted)}), so it waits for you.`;

  // Rust keeps tests beside the code they are for.
  const holdsTests = (path: string | null) =>
    path !== null && (isTest(path) || path.endsWith(".rs"));
  const tests = files.filter(({ from, to }) => holdsTests(from) && holdsTests(to));
  if (tests.length === 0) return null;
  /** How many lines of each file match `pattern`. */
  const count = (commit: string, pattern: string, where: ReadonlyArray<string>) =>
    read(
      ["grep", "-c", "-z", "-E", "-e", pattern, commit, "--"].concat(
        where.map((path) => `:(literal)${path}`),
      ),
      1,
    ).pipe(
      Effect.map((found) =>
        found === null
          ? null
          : new Map(
              [...found.matchAll(/([^\0]*)\0(\d+)\n/g)].map(([, name, lines]) => [
                name!.slice(commit.length + 1),
                Number(lines),
              ]),
            ),
      ),
    );
  for (const [pattern, sign, says] of [
    [TEST_STARTS, -1, "It takes out tests"],
    [TEST_STOPS, 1, "It switches off tests"],
  ] as const) {
    const before = yield* count(
      from,
      pattern,
      tests.map((file) => file.from!),
    );
    const after = yield* count(
      headSha,
      pattern,
      tests.map((file) => file.to!),
    );
    if (before === null || after === null) return UNREAD;
    const worse = tests
      .filter((file) => ((after.get(file.to!) ?? 0) - (before.get(file.from!) ?? 0)) * sign > 0)
      .map((file) => file.to!);
    if (worse.length > 0) return `${says} (${named(worse)}), so it waits for you.`;
  }
  return null;
});
