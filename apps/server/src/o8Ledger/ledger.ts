/**
 * Ledgers agents keep per repository in oper8: features that pass only with proof, problems that
 * keep coming back, and whether a harness component lifts a model's score. One JSON file per
 * repository in the state folder, so worktrees of a repository share it and no
 * database migration touches it.
 */
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Random from "effect/Random";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ServerConfig from "../config.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";

export const FeatureStatus = Schema.Literals(["failing", "passing", "blocked"]);
export const VerificationStatus = Schema.Literals(["passed", "failed", "skipped"]);
export const ProblemStatus = Schema.Literals(["open", "fixed", "verified", "wontfix"]);
export const RemedyOutcome = Schema.Literals(["worked", "failed", "unknown"]);
export const Lifecycle = Schema.Literals(["retained", "candidate", "shadow_only", "retired"]);

export const Verification = Schema.Struct({
  at: Schema.String,
  status: VerificationStatus,
  evidence: Schema.String,
  command: Schema.optionalKey(Schema.Array(Schema.String)),
  exitCode: Schema.optionalKey(Schema.Number),
  modelId: Schema.optionalKey(Schema.String),
  threadId: Schema.optionalKey(Schema.String),
});

export const Feature = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  description: Schema.optionalKey(Schema.String),
  priority: Schema.Number,
  verificationCommand: Schema.optionalKey(Schema.Array(Schema.String)),
  status: FeatureStatus,
  createdAt: Schema.String,
  updatedAt: Schema.String,
  verifications: Schema.Array(Verification),
});
export type Feature = typeof Feature.Type;

export const Occurrence = Schema.Struct({
  at: Schema.String,
  evidence: Schema.String,
  threadId: Schema.optionalKey(Schema.String),
});

export const Remedy = Schema.Struct({
  at: Schema.String,
  description: Schema.String,
  outcome: RemedyOutcome,
  threadId: Schema.optionalKey(Schema.String),
});

export const Problem = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  symptom: Schema.String,
  status: ProblemStatus,
  createdAt: Schema.String,
  updatedAt: Schema.String,
  occurrences: Schema.Array(Occurrence),
  remedies: Schema.Array(Remedy),
  closure: Schema.optionalKey(
    Schema.Struct({
      at: Schema.String,
      evidence: Schema.String,
      threadId: Schema.optionalKey(Schema.String),
    }),
  ),
});
export type Problem = typeof Problem.Type;

export const Measurement = Schema.Struct({
  at: Schema.String,
  componentKey: Schema.String,
  modelId: Schema.String,
  baselineScore: Schema.Number,
  enabledScore: Schema.Number,
  sampleCount: Schema.Number,
  evidence: Schema.optionalKey(Schema.String),
});
export type Measurement = typeof Measurement.Type;

export const Transition = Schema.Struct({
  at: Schema.String,
  componentKey: Schema.String,
  modelId: Schema.String,
  lifecycle: Lifecycle,
  reason: Schema.String,
});
export type Transition = typeof Transition.Type;

export const Ledger = Schema.Struct({
  repository: Schema.String,
  features: Schema.Array(Feature),
  problems: Schema.Array(Problem),
  measurements: Schema.Array(Measurement),
  transitions: Schema.Array(Transition),
});
export type Ledger = typeof Ledger.Type;

export const ComponentStatus = Schema.Struct({
  componentKey: Schema.String,
  modelId: Schema.String,
  lifecycle: Lifecycle,
  samples: Schema.Number,
  weightedLift: Schema.NullOr(Schema.Number),
  recommendation: Schema.String,
  lastMeasuredAt: Schema.NullOr(Schema.String),
});
export type ComponentStatus = typeof ComponentStatus.Type;

/** A component needs this many samples before its lift counts as evidence either way. */
export const EVIDENCE_SAMPLES = 20;

export class LedgerRefusal extends Schema.TaggedError<LedgerRefusal>()("LedgerRefusal", {
  message: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {}

export const emptyLedger = (repository: string): Ledger => ({
  repository,
  features: [],
  problems: [],
  measurements: [],
  transitions: [],
});

const byPriority = (left: Feature, right: Feature) =>
  left.priority - right.priority || left.createdAt.localeCompare(right.createdAt);

/** Failing first, then blocked, then passing; the most urgent of each first. */
export function sortFeatures(features: ReadonlyArray<Feature>): Feature[] {
  const rank = { failing: 0, blocked: 1, passing: 2 } as const;
  return [...features].sort(
    (left, right) => rank[left.status] - rank[right.status] || byPriority(left, right),
  );
}

export function addFeature(
  ledger: Ledger,
  input: {
    readonly id: string;
    readonly at: string;
    readonly title: string;
    readonly description?: string | undefined;
    readonly priority?: number | undefined;
    readonly verificationCommand?: ReadonlyArray<string> | undefined;
  },
): { ledger: Ledger; feature: Feature } {
  const feature: Feature = {
    id: input.id,
    title: input.title,
    ...(input.description === undefined ? {} : { description: input.description }),
    priority: input.priority ?? 100,
    ...(input.verificationCommand === undefined
      ? {}
      : { verificationCommand: [...input.verificationCommand] }),
    status: "failing",
    createdAt: input.at,
    updatedAt: input.at,
    verifications: [],
  };
  return { ledger: { ...ledger, features: [...ledger.features, feature] }, feature };
}

/**
 * Records a check. A feature passes only on a passed check with written proof; a failed one sets
 * it back to failing, and a skipped one leaves it where it was.
 */
export function verifyFeature(
  ledger: Ledger,
  input: {
    readonly featureId: string;
    readonly verification: typeof Verification.Type;
    readonly blocked?: boolean | undefined;
  },
): Effect.Effect<{ ledger: Ledger; feature: Feature }, LedgerRefusal> {
  const current = ledger.features.find((feature) => feature.id === input.featureId);
  if (!current) {
    return Effect.fail(new LedgerRefusal({ message: `No feature ${input.featureId}.` }));
  }
  if (input.verification.evidence.trim().length === 0) {
    return Effect.fail(
      new LedgerRefusal({ message: "Proof is required: paste the output that shows the result." }),
    );
  }
  const status =
    input.blocked === true
      ? "blocked"
      : input.verification.status === "passed"
        ? "passing"
        : input.verification.status === "failed"
          ? "failing"
          : current.status;
  const feature: Feature = {
    ...current,
    status,
    updatedAt: input.verification.at,
    verifications: [...current.verifications, input.verification],
  };
  return Effect.succeed({
    ledger: {
      ...ledger,
      features: ledger.features.map((each) => (each.id === feature.id ? feature : each)),
    },
    feature,
  });
}

/** Opens a problem, or adds an occurrence to one that came back, which reopens it. */
export function recordProblem(
  ledger: Ledger,
  input: {
    readonly id: string;
    readonly at: string;
    readonly problemId?: string | undefined;
    readonly title?: string | undefined;
    readonly symptom?: string | undefined;
    readonly evidence: string;
    readonly threadId?: string | undefined;
  },
): Effect.Effect<{ ledger: Ledger; problem: Problem }, LedgerRefusal> {
  const occurrence = {
    at: input.at,
    evidence: input.evidence,
    ...(input.threadId === undefined ? {} : { threadId: input.threadId }),
  };
  if (input.problemId !== undefined) {
    const current = ledger.problems.find((problem) => problem.id === input.problemId);
    if (!current) {
      return Effect.fail(new LedgerRefusal({ message: `No problem ${input.problemId}.` }));
    }
    const { closure: _closure, ...open } = current;
    const problem: Problem = {
      ...open,
      status: "open",
      updatedAt: input.at,
      occurrences: [...current.occurrences, occurrence],
    };
    return Effect.succeed({
      ledger: {
        ...ledger,
        problems: ledger.problems.map((each) => (each.id === problem.id ? problem : each)),
      },
      problem,
    });
  }
  if (!input.title?.trim() || !input.symptom?.trim()) {
    return Effect.fail(
      new LedgerRefusal({ message: "A new problem needs a title and its symptom." }),
    );
  }
  const problem: Problem = {
    id: input.id,
    title: input.title,
    symptom: input.symptom,
    status: "open",
    createdAt: input.at,
    updatedAt: input.at,
    occurrences: [occurrence],
    remedies: [],
  };
  return Effect.succeed({
    ledger: { ...ledger, problems: [...ledger.problems, problem] },
    problem,
  });
}

/**
 * Adds a remedy tried, closes the problem, or both. Closing as fixed or verified takes proof;
 * verified means a check after the fix showed the symptom gone.
 */
export function updateProblem(
  ledger: Ledger,
  input: {
    readonly at: string;
    readonly problemId: string;
    readonly remedy?:
      | { readonly description: string; readonly outcome: (typeof Remedy.Type)["outcome"] }
      | undefined;
    readonly close?:
      | { readonly status: "fixed" | "verified" | "wontfix"; readonly evidence: string }
      | undefined;
    readonly threadId?: string | undefined;
  },
): Effect.Effect<{ ledger: Ledger; problem: Problem }, LedgerRefusal> {
  const current = ledger.problems.find((problem) => problem.id === input.problemId);
  if (!current) {
    return Effect.fail(new LedgerRefusal({ message: `No problem ${input.problemId}.` }));
  }
  if (input.remedy === undefined && input.close === undefined) {
    return Effect.fail(new LedgerRefusal({ message: "Pass a remedy, a close, or both." }));
  }
  if (input.close !== undefined && input.close.evidence.trim().length === 0) {
    return Effect.fail(
      new LedgerRefusal({ message: "Closing takes proof: what shows the symptom is gone." }),
    );
  }
  const thread = input.threadId === undefined ? {} : { threadId: input.threadId };
  const problem: Problem = {
    ...current,
    updatedAt: input.at,
    remedies:
      input.remedy === undefined
        ? current.remedies
        : [...current.remedies, { at: input.at, ...input.remedy, ...thread }],
    ...(input.close === undefined
      ? {}
      : {
          status: input.close.status,
          closure: { at: input.at, evidence: input.close.evidence, ...thread },
        }),
  };
  return Effect.succeed({
    ledger: {
      ...ledger,
      problems: ledger.problems.map((each) => (each.id === problem.id ? problem : each)),
    },
    problem,
  });
}

/** Lift per component and model: enabled minus baseline, weighted by samples. */
export function componentStatuses(
  ledger: Ledger,
  filter: { readonly componentKey?: string | undefined; readonly modelId?: string | undefined },
): ComponentStatus[] {
  const keys = new Map<string, { componentKey: string; modelId: string }>();
  for (const entry of [...ledger.measurements, ...ledger.transitions]) {
    if (filter.componentKey !== undefined && entry.componentKey !== filter.componentKey) continue;
    if (filter.modelId !== undefined && entry.modelId !== filter.modelId) continue;
    keys.set(`${entry.componentKey}\u0000${entry.modelId}`, entry);
  }
  return [...keys.values()]
    .map(({ componentKey, modelId }) => {
      const measured = ledger.measurements.filter(
        (each) => each.componentKey === componentKey && each.modelId === modelId,
      );
      const samples = measured.reduce((sum, each) => sum + each.sampleCount, 0);
      const weightedLift =
        samples === 0
          ? null
          : measured.reduce(
              (sum, each) => sum + (each.enabledScore - each.baselineScore) * each.sampleCount,
              0,
            ) / samples;
      const lifecycle =
        ledger.transitions.findLast(
          (each) => each.componentKey === componentKey && each.modelId === modelId,
        )?.lifecycle ?? "retained";
      return {
        componentKey,
        modelId,
        lifecycle,
        samples,
        weightedLift,
        recommendation: recommend(lifecycle, samples, weightedLift),
        lastMeasuredAt: measured.at(-1)?.at ?? null,
      };
    })
    .sort(
      (left, right) =>
        left.componentKey.localeCompare(right.componentKey) ||
        left.modelId.localeCompare(right.modelId),
    );
}

function recommend(
  lifecycle: Transition["lifecycle"],
  samples: number,
  lift: number | null,
): string {
  if (lifecycle === "retired") return "Retired. Measure again before bringing it back.";
  if (lift === null || samples < EVIDENCE_SAMPLES) {
    return `Keep measuring: ${samples} of ${EVIDENCE_SAMPLES} samples.`;
  }
  if (lift > 0) return "It helps this model: keep it.";
  if (lifecycle === "shadow_only") return "No lift with enough samples: it can be retired.";
  return "No lift with enough samples: move it to shadow_only, then measure again.";
}

/** Retiring needs shadow-only state first and enough samples that show no lift. */
export function transitionComponent(
  ledger: Ledger,
  input: Transition,
): Effect.Effect<{ ledger: Ledger; status: ComponentStatus }, LedgerRefusal> {
  const [current] = componentStatuses(ledger, input);
  if (input.lifecycle === "retired") {
    if (current?.lifecycle !== "shadow_only") {
      return Effect.fail(
        new LedgerRefusal({ message: "Move it to shadow_only and measure there before retiring." }),
      );
    }
    if (
      current.samples < EVIDENCE_SAMPLES ||
      current.weightedLift === null ||
      current.weightedLift > 0
    ) {
      return Effect.fail(
        new LedgerRefusal({
          message: `Retiring needs ${EVIDENCE_SAMPLES}+ samples with no lift; it has ${current.samples} at ${current.weightedLift ?? "no"} lift.`,
        }),
      );
    }
  }
  const next = { ...ledger, transitions: [...ledger.transitions, input] };
  return Effect.succeed({ ledger: next, status: componentStatuses(next, input)[0]! });
}

// One writer at a time across every repository's file; the files are small.
const writes = Semaphore.makeUnsafe(1);

const decodeLedger = Schema.decodeUnknownEffect(Schema.fromJsonString(Ledger));
const encodeLedger = Schema.encodeEffect(Schema.fromJsonString(Ledger));

/** Worktrees of one repository share its ledger, found through Git's common directory. */
const ledgerFile = Effect.fn("O8Ledger.ledgerFile")(function* (repoPath: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const git = yield* GitVcsDriver.GitVcsDriver;
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const result = yield* git
    .execute({
      operation: "O8Ledger.repository",
      cwd: repoPath,
      args: ["rev-parse", "--path-format=absolute", "--git-common-dir"],
      allowNonZeroExit: true,
    })
    .pipe(
      Effect.mapError(
        (cause) => new LedgerRefusal({ message: `${repoPath} is not readable.`, cause }),
      ),
    );
  if (result.exitCode !== 0) {
    return yield* new LedgerRefusal({ message: `${repoPath} is not in a Git repository.` });
  }
  const commonDir = yield* fs
    .realPath(result.stdout.trim())
    .pipe(
      Effect.mapError(
        (cause) => new LedgerRefusal({ message: `${repoPath} is not readable.`, cause }),
      ),
    );
  const repository = path.basename(commonDir) === ".git" ? path.dirname(commonDir) : commonDir;
  // The repository's own path, made a file name, so the folder reads at a glance.
  const key = commonDir.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+/, "");
  return { repository, file: path.join(stateDir, "o8-ledger", `${key}.json`) };
});

const load = Effect.fn("O8Ledger.load")(function* (location: {
  readonly repository: string;
  readonly file: string;
}) {
  const fs = yield* FileSystem.FileSystem;
  const exists = yield* fs.exists(location.file).pipe(Effect.orElseSucceed(() => false));
  if (!exists) return emptyLedger(location.repository);
  return yield* fs.readFileString(location.file).pipe(
    Effect.flatMap(decodeLedger),
    Effect.mapError(
      (cause) =>
        new LedgerRefusal({ message: `The ledger at ${location.file} could not be read.`, cause }),
    ),
  );
});

/** Reads a repository's ledger. */
export const read = Effect.fn("O8Ledger.read")(function* (repoPath: string) {
  return yield* load(yield* ledgerFile(repoPath));
});

/** Changes a repository's ledger and saves it with an atomic replace. */
export const change = Effect.fn("O8Ledger.change")(
  function* <A>(
    repoPath: string,
    update: (
      ledger: Ledger,
      stamp: { readonly at: string; readonly id: string },
    ) => Effect.Effect<{ readonly ledger: Ledger } & A, LedgerRefusal>,
  ) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const location = yield* ledgerFile(repoPath);
    const at = DateTime.formatIso(yield* DateTime.now);
    const id = ((yield* Random.nextInt) >>> 0).toString(16).padStart(8, "0").slice(-8);
    const result = yield* load(location).pipe(
      Effect.flatMap((ledger) => update(ledger, { at, id })),
    );
    const temporary = `${location.file}.${id}.tmp`;
    yield* encodeLedger(result.ledger).pipe(
      Effect.tap(() => fs.makeDirectory(path.dirname(location.file), { recursive: true })),
      Effect.flatMap((json) => fs.writeFileString(temporary, `${json}\n`)),
      Effect.andThen(fs.rename(temporary, location.file)),
      Effect.mapError(
        (cause) => new LedgerRefusal({ message: "The ledger could not be saved.", cause }),
      ),
    );
    return result;
  },
  (effect) => writes.withPermits(1)(effect),
);
