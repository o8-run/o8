import * as Atom from "effect/reactivity/Atom";

import { minuteAtom } from "./minuteAtom.ts";
import { threadKey } from "./entities.ts";
import type { EnvironmentThreadShell } from "./models.ts";
import { effectiveSnoozed } from "./threadSettled.ts";
import { resolveThreadListStatus, resolveThreadRequest } from "./threadStatus.ts";

/** How the agents are doing, as a whole. */
export interface O8Mood {
  readonly working: number;
  /** A chat waits for an answer, an OK or a step from the owner. */
  readonly needsYou: boolean;
  /** Counts up each time one finishes. */
  readonly finished: number;
}

const RESTING: O8Mood = { working: 0, needsYou: false, finished: 0 };

export function createO8MoodAtom(
  threadShellsAtom: Atom.Atom<ReadonlyArray<EnvironmentThreadShell>>,
) {
  let previous = RESTING;
  let busy: ReadonlySet<string> = new Set();
  return Atom.make((get): O8Mood => {
    const now = get(minuteAtom);
    const next = new Set<string>();
    let { finished } = previous;
    let working = 0;
    let needsYou = false;
    for (const shell of get(threadShellsAtom)) {
      if (shell.archivedAt !== null) continue;
      if (resolveThreadRequest(shell) && !effectiveSnoozed(shell, { now })) needsYou = true;
      const key = threadKey({ environmentId: shell.environmentId, threadId: shell.id });
      const status = resolveThreadListStatus(shell);
      if (status === "working" || status === "preparing") working += 1;
      if (status !== "ready" && status !== "failed" && status !== "limited") {
        // A lost connection or a question keeps what was known: only work that ended counts.
        const running = status === "working" || status === "preparing" || status === "waiting";
        if (running || busy.has(key)) next.add(key);
      } else if (status === "ready" && busy.has(key) && shell.latestRun?.status === "completed") {
        finished += 1;
      }
    }
    busy = next;
    if (
      working !== previous.working ||
      needsYou !== previous.needsYou ||
      finished !== previous.finished
    )
      previous = { working, needsYou, finished };
    return previous;
  }).pipe(Atom.withLabel("o8-mood"));
}
