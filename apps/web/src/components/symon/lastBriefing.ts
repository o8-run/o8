import type { EnvironmentSymonBriefing } from "@oper8/contracts/speech";
import { create } from "zustand";

export type SymonDecision = EnvironmentSymonBriefing["waiting"][number];

/** Kept between visits so the page opens on the last briefing, and the sidebar can count from it. */
export const useLastBriefing = create<{
  readonly briefing: EnvironmentSymonBriefing | null;
  /** Titles answered since he wrote this briefing, so none comes back before he writes the next. */
  readonly answered: ReadonlyArray<string>;
}>(() => ({ briefing: null, answered: [] }));

export const keepBriefing = (briefing: EnvironmentSymonBriefing) =>
  useLastBriefing.setState((last) => ({
    briefing,
    answered: last.briefing?.updatedAt === briefing.updatedAt ? last.answered : [],
  }));

export const markAnswered = (title: string, answered: boolean) =>
  useLastBriefing.setState((last) => ({
    answered: [...last.answered.filter((other) => other !== title), ...(answered ? [title] : [])],
  }));

/** What still needs the person, in the order he put it. */
export const stillWaiting = (last: ReturnType<typeof useLastBriefing.getState>) =>
  last.briefing?.waiting.filter(({ title }) => !last.answered.includes(title)) ?? [];
