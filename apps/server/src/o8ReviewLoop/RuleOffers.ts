/**
 * Offers the owner a line for the project's rule file when the agents keep making a mistake the
 * reviewer finds, and on a yes opens the pull request that adds it. The line lands on the branch
 * the work goes into, because the reviewer trusts no other copy of the rules.
 */
import { CommandId } from "@oper8/contracts/baseSchemas";
import {
  type O8ReviewLoop,
  O8ReviewLoopError,
  type O8ReviewLoopState,
  type O8RuleOffer,
} from "@oper8/contracts/o8ReviewLoop";
import { randomUuidV4 } from "@oper8/provider-core/server/randomUuid";
import { resolveProjectSettings } from "@oper8/shared/projectSettings";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Semaphore from "effect/Semaphore";

import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as PullRequestService from "../pullRequest/PullRequestService.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as SourceControlProviderRegistry from "../sourceControl/SourceControlProviderRegistry.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import { loopIdOf } from "./reviewLoopRules.ts";
import type { ReviewLoopStore } from "./reviewLoopStore.ts";
import {
  judgePrompt,
  mistakesToCompare,
  parseJudgement,
  withOffer,
  withRule,
} from "./ruleOfferRules.ts";

/** Claude Code reads only this file, so a new AGENTS.md needs it to point there. */
const CLAUDE_POINTER = "@AGENTS.md\n";
const REGULAR_FILE = "100644";

const refuse = (message: string) => new O8ReviewLoopError({ message });
const refOf = ({ projectId, host, repository, number }: O8ReviewLoop) => ({
  projectId,
  host,
  repository,
  number,
});

export const makeRuleOffers = Effect.fn("O8RuleOffers.make")(function* (
  store: ReviewLoopStore,
  mergesOnItsOwn: (state: O8ReviewLoopState, projectId: O8ReviewLoop["projectId"]) => boolean,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const git = yield* GitVcsDriver.GitVcsDriver;
  const engine = yield* Orchestrator.OrchestratorV2;
  const pullRequests = yield* PullRequestService.PullRequestService;
  const providers = yield* SourceControlProviderRegistry.SourceControlProviderRegistry;
  const settings = yield* ServerSettings.ServerSettingsService;
  const textGeneration = yield* TextGeneration.TextGeneration;
  const serviceScope = yield* Effect.scope;
  const checks = Semaphore.makeUnsafe(1);
  const now = DateTime.now.pipe(Effect.map(DateTime.formatIso));

  const run = (cwd: string, args: ReadonlyArray<string>, stdin?: string) =>
    git
      .execute({
        operation: "o8RuleOffers",
        cwd,
        args,
        ...(stdin === undefined ? {} : { stdin }),
        timeoutMs: 120_000,
      })
      .pipe(Effect.map(({ stdout }) => stdout));

  /**
   * The rule file at the top of `commit`. A link is passed over for the file it stands for, and
   * null means the project keeps its rules somewhere this cannot add to.
   */
  const ruleFileAt = Effect.fn("O8RuleOffers.ruleFileAt")(function* (cwd: string, commit: string) {
    const entries = (yield* run(cwd, ["ls-tree", "-z", commit])).split("\0").filter(Boolean);
    const found = ["AGENTS.md", "CLAUDE.md"].flatMap((file) => {
      const entry = entries.find((line) => line.endsWith(`\t${file}`));
      return entry === undefined ? [] : [{ file, regular: entry.startsWith("100") }];
    });
    if (found.length === 0) return { entries, file: "AGENTS.md", text: "", isNew: true };
    const regular = found.find((entry) => entry.regular);
    if (regular === undefined) return null;
    const { file } = regular;
    return { entries, file, text: yield* run(cwd, ["show", `${commit}:${file}`]), isNew: false };
  });

  const saveOffers = (change: (offers: ReadonlyArray<O8RuleOffer>) => ReadonlyArray<O8RuleOffer>) =>
    store.modify((state) =>
      Effect.succeed([
        undefined,
        { ...state, ruleOffers: change(state.ruleOffers ?? []) },
      ] as const),
    );
  const updateOffer = (offerId: string, change: Partial<O8RuleOffer>) =>
    Effect.flatMap(now, (updatedAt) =>
      saveOffers((offers) =>
        offers.map((offer) => (offer.id === offerId ? { ...offer, ...change, updatedAt } : offer)),
      ),
    );

  const check = Effect.fn("O8RuleOffers.check")(function* (loopId: string) {
    const { loops } = yield* store.get;
    const loop = loops.find((candidate) => candidate.id === loopId);
    const at = yield* now;
    const compared = loop && mistakesToCompare(loops, loop, Date.parse(at));
    if (loop === undefined || compared == null) return;
    const { workspaceRoot, baseBranch } = yield* pullRequests.detail(refOf(loop));
    const rules = yield* ruleFileAt(workspaceRoot, `refs/remotes/origin/${baseBranch}`);
    if (rules === null) return;
    // The empty folder keeps the model out of every checkout; its prompt is all it reads.
    const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "o8-rule-offer-" });
    const { transcription: reply } = yield* textGeneration.generateTranscriptionPostProcessing({
      cwd,
      prompt: judgePrompt({ ...compared, file: rules.file, rules: rules.text }),
      modelSelection: resolveProjectSettings(yield* settings.getSettings, loop.projectId).settings
        .textGenerationModelSelection,
    });
    const judged = parseJudgement(reply, compared);
    if (judged === null) return;
    const id = yield* randomUuidV4;
    yield* saveOffers((offers) =>
      withOffer(offers, {
        ...judged,
        id,
        loopId,
        threadId: loop.authorThreadId,
        file: rules.file,
        updatedAt: at,
      }),
    );
  }, Effect.scoped);

  /** Commits the rule on top of the base branch without touching any checkout, and pushes it. */
  const pushRule = Effect.fn("O8RuleOffers.pushRule")(function* (input: {
    readonly offer: O8RuleOffer;
    readonly cwd: string;
    readonly baseBranch: string;
    readonly branch: string;
    readonly title: string;
    readonly body: string;
  }) {
    const { cwd, baseBranch } = input;
    const base = `refs/remotes/origin/${baseBranch}`;
    yield* run(cwd, [
      "fetch",
      "--quiet",
      "--no-tags",
      "origin",
      `+refs/heads/${baseBranch}:${base}`,
    ]);
    const parent = (yield* run(cwd, ["rev-parse", base])).trim();
    const rules = yield* ruleFileAt(cwd, parent);
    if (rules === null) return yield* refuse("The project's rule file is a link to another file.");
    const written = [
      [rules.file, withRule(rules.text, input.offer.rule)] as const,
      ...(rules.isNew ? [["CLAUDE.md", CLAUDE_POINTER] as const] : []),
    ];
    const names = written.map(([name]) => name);
    const added = yield* Effect.forEach(written, ([name, text]) =>
      run(cwd, ["hash-object", "-w", "--stdin"], text).pipe(
        Effect.map((blob) => `${REGULAR_FILE} blob ${blob.trim()}\t${name}`),
      ),
    );
    const kept = rules.entries.filter(
      (entry) => !names.some((name) => entry.endsWith(`\t${name}`)),
    );
    const tree = yield* run(cwd, ["mktree", "-z"], [...kept, ...added, ""].join("\0"));
    const commit = (yield* run(
      cwd,
      ["commit-tree", tree.trim(), "-p", parent, "-F", "-"],
      `${input.title}\n\n${input.body}\n`,
    )).trim();
    yield* git.execute({
      operation: "o8RuleOffers.push",
      cwd,
      // A pre-push hook would test the checkout, which this commit was not made in.
      args: ["push", "--no-verify", "origin", `+${commit}:refs/heads/${input.branch}`],
      pushes: true,
      timeoutMs: 120_000,
    });
    return commit;
  });

  const add = Effect.fn("O8RuleOffers.add")(function* (offer: O8RuleOffer) {
    const loop = (yield* store.get).loops.find((candidate) => candidate.id === offer.loopId);
    if (loop === undefined) return yield* refuse("The review it came from is gone.");
    const { workspaceRoot: cwd, baseBranch } = yield* pullRequests.detail(refOf(loop));
    const branch = `oper8/rule-${offer.id.slice(0, 8)}`;
    const title = `docs: add a review rule to ${offer.file}`;
    const body = `The reviewer found the same mistake in ${offer.pullRequests.map((number) => `#${number}`).join(", ")}. This rule is there so it is not made again:\n\n> ${offer.rule}`;
    const headSha = yield* pushRule({ offer, cwd, baseBranch, branch, title, body });
    const provider = yield* providers.resolve({ cwd });
    const directory = yield* fs.makeTempDirectoryScoped({ prefix: "o8-rule-offer-" });
    const bodyFile = path.join(directory, "body.md");
    yield* fs.writeFileString(bodyFile, body);
    const existing = provider
      .listChangeRequests({ cwd, headSelector: branch, state: "open", limit: 1 })
      .pipe(Effect.map((found) => found[0]));
    // A second try finds the pull request that a cut-short first one opened.
    const opened =
      (yield* existing.pipe(Effect.orElseSucceed(() => undefined))) ??
      (yield* provider.createChangeRequest({
        cwd,
        baseRefName: baseBranch,
        headSelector: branch,
        title,
        bodyFile,
      })) ??
      (yield* existing);
    if (opened === undefined) return yield* refuse("The pull request did not open.");
    const { number, url } = opened;
    const { host, repository, projectId, authorThreadId } = loop;
    const id = loopIdOf({ host, repository, number });
    const createdAt = yield* now;
    // It is in the loop as passed before the chat links it, since the owner already read the line.
    yield* store.modify((state) =>
      Effect.succeed([
        undefined,
        {
          ...state,
          loops: [
            ...state.loops.filter((candidate) => candidate.id !== id),
            {
              id,
              projectId,
              authorThreadId,
              reviewerThreadId: null,
              reviewerModel: null,
              host,
              repository,
              number,
              url,
              title,
              baseBranch,
              status: "awaiting-approval" as const,
              readyReason: "passed" as const,
              headSha,
              rounds: [],
              maxRounds: loop.maxRounds,
              extraRounds: 0,
              pending: null,
              error: null,
              mergedSha: null,
              mergesItself: mergesOnItsOwn(state, projectId),
              createdAt,
              updatedAt: createdAt,
            },
          ],
        },
      ] as const),
    );
    yield* engine.dispatch({
      type: "thread.pull-request.link",
      commandId: CommandId.make(`o8-rule-offer:${offer.id}:${number}`),
      threadId: authorThreadId,
      host,
      repository,
      number,
      url,
      source: "created",
    });
  }, Effect.scoped);

  const messageOf = (cause: unknown) => {
    const { detail, message } = (cause ?? {}) as { readonly detail?: unknown; message?: unknown };
    return [detail, message].find((text) => typeof text === "string" && text.trim() !== "") as
      | string
      | undefined;
  };

  return {
    /** Looks for a repeat in what the author just fixed, without holding up the loop. */
    check: (loopId: string) =>
      checks
        .withPermits(1)(check(loopId))
        .pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("oper8 rule offer check failed", { loopId, cause }),
          ),
          Effect.forkIn(serviceScope),
          Effect.asVoid,
        ),
    answer: Effect.fn("O8RuleOffers.answer")(function* (input: {
      readonly offerId: string;
      readonly accept: boolean;
    }) {
      const offer = (yield* store.get).ruleOffers?.find(({ id }) => id === input.offerId);
      if (offer === undefined || (offer.status !== "offered" && offer.status !== "failed")) {
        return yield* refuse("This rule is no longer waiting for you.");
      }
      if (!input.accept) return yield* updateOffer(offer.id, { status: "declined" });
      yield* updateOffer(offer.id, { status: "adding" });
      yield* add(offer).pipe(
        Effect.andThen(updateOffer(offer.id, { status: "added" })),
        Effect.catch((cause) =>
          Effect.logWarning("oper8 rule could not be added", { cause }).pipe(
            Effect.andThen(
              updateOffer(offer.id, {
                status: "failed",
                error: messageOf(cause) ?? "The rule could not be added.",
              }),
            ),
          ),
        ),
        Effect.forkIn(serviceScope),
      );
    }),
  };
});
