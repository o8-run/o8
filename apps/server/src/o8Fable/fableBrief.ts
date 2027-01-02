/**
 * One hard question to Fable on a short brief instead of a whole chat. The idea comes from the
 * first oper8's Fable mode, where the same review cost nine times less on a brief and held up.
 */
import type { ServerProvider } from "@oper8/contracts/server";

import { type PlanLimits, readPlanLimits } from "../o8Limits/limitRules.ts";

export const MAX_BRIEF_CHARS = 12_000;
export const MAX_PIECES_CHARS = 40_000;
const NEARLY_OUT = 3;
const NEED = "NEED:";

export interface FableQuestion {
  readonly question: string;
  readonly brief: string;
  readonly pieces: ReadonlyArray<{ readonly name: string; readonly text: string }>;
}

export const fablePrompt = (input: FableQuestion): string =>
  [
    `Another agent is doing the work and asks you to settle one hard question. You see only what is below: not its chat, not its files. Think it through, then answer in plain text, under 350 words:
- First line: the decision itself, in one sentence.
- Then the reasons that settle it, the strongest first, and the risk it carries.
- Then the first step, and what you would have to learn to change your mind.
Do not repeat the brief. The brief may be wrong or may lean one way: say so when it does not add up.

When one missing fact, file or number would change your answer, do not guess. Answer with one line that starts with "${NEED}" and names exactly that.
When you are asked whether existing code for sign-in, security, payments, stored data or a database change is right, and the brief only describes that code, answer with "${NEED}" and name the code. A choice between designs needs no code: decide it from the brief.`,
    `<question>\n${input.question}\n</question>`,
    `<brief>\n${input.brief}\n</brief>`,
    ...input.pieces.map(
      ({ name, text }) => `<piece name=${JSON.stringify(name)}>\n${text}\n</piece>`,
    ),
  ].join("\n\n");

export type FableReply =
  | { readonly answer: string }
  | {
      /** What it has to see before it can answer. */
      readonly needs: string;
    };

export const readFableReply = (text: string): FableReply => {
  const reply = text.trim();
  return reply.startsWith(NEED) ? { needs: reply.slice(NEED.length).trim() } : { answer: reply };
};

const FABLE = /^claude-fable-(\d+(?:-\d+)*)/;

const newestFable = (provider: ServerProvider): string | null =>
  provider.models
    .filter(
      ({ slug, supportsTextGeneration }) => FABLE.test(slug) && supportsTextGeneration !== false,
    )
    .map(({ slug }) => slug)
    .toSorted((left, right) => right.localeCompare(left, "en", { numeric: true }))[0] ?? null;

export interface FableSeat {
  readonly provider: ServerProvider;
  readonly model: string;
}

/** Fable on the asking chat's own account when it has it, else on the first account that does. */
export const pickFable = (
  providers: ReadonlyArray<ServerProvider>,
  own: string | undefined,
): FableSeat | null =>
  providers
    .filter(
      ({ enabled, installed, auth }) => enabled && installed && auth.status !== "unauthenticated",
    )
    .toSorted((left, right) => Number(right.instanceId === own) - Number(left.instanceId === own))
    .flatMap((provider) => {
      const model = newestFable(provider);
      return model === null ? [] : [{ provider, model }];
    })[0] ?? null;

/** When Fable's part of the week, or the week itself, is nearly used up: when it is back. */
export const fableBackAt = (provider: ServerProvider, now: number): number | null => {
  const { week, models }: PlanLimits = readPlanLimits(provider.usageLimits?.windows ?? [], now);
  const out = [week, ...models.filter(({ label }) => /fable/i.test(label))].find(
    (window) => window !== null && window.left <= NEARLY_OUT,
  );
  return out?.resetsAt ?? null;
};
