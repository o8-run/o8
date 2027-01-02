import type { EnvironmentId } from "@oper8/contracts/baseSchemas";
import type { ScopedThreadRef } from "@oper8/contracts/environment";
import { threadRecentUse } from "@oper8/shared/paletteSearch";

import { scopedProjectKey, scopeProjectRef } from "./environment/scoped.ts";
import type { EnvironmentProject, EnvironmentThreadShell } from "./state/models.ts";
import {
  deriveLogicalProjectKeyFromSettings,
  type ProjectGroupingSettings,
} from "./state/projectGrouping.ts";
import { type ThreadOpenLedger, filterSearchableThreads } from "./state/threadSearch.ts";
import { threadLinkMatcher } from "./threadLinkPicker.ts";

const MOST_TARGETS = 30;

export interface ForwardTarget {
  readonly thread: EnvironmentThreadShell;
  readonly projectTitle: string | undefined;
}

/**
 * The chats an answer can be forwarded to: the ones in the same project first, then whichever was
 * used last. Threads on a machine that isn't connected can't take a draft, so they are left out.
 */
export function forwardTargets(input: {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly source: ScopedThreadRef;
  readonly connected: ReadonlyArray<EnvironmentId>;
  readonly query: string;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  /** Decides which projects on different machines count as the same one. */
  readonly grouping: ProjectGroupingSettings;
  readonly threadOpens: ThreadOpenLedger;
}): ForwardTarget[] {
  const { source } = input;
  const projects = new Map(
    input.projects.map((project) => [
      scopedProjectKey(scopeProjectRef(project.environmentId, project.id)),
      { title: project.title, key: deriveLogicalProjectKeyFromSettings(project, input.grouping) },
    ]),
  );
  const projectOf = (thread: EnvironmentThreadShell) =>
    projects.get(scopedProjectKey(scopeProjectRef(thread.environmentId, thread.projectId)));
  const connected = new Set(input.connected);
  const matches = threadLinkMatcher(input.query);
  const isSource = (thread: EnvironmentThreadShell) =>
    thread.environmentId === source.environmentId && thread.id === source.threadId;
  const sourceThread = input.threads.find(isSource);
  const sourceProject = sourceThread && projectOf(sourceThread)?.key;
  const candidates = filterSearchableThreads(input.threads)
    .filter((thread) => connected.has(thread.environmentId) && !isSource(thread))
    .map((thread) => {
      const project = projectOf(thread);
      return {
        thread,
        projectTitle: project?.title,
        rank: matches(`${thread.title} ${project?.title ?? ""}`),
        sameProject: Number(sourceProject !== undefined && project?.key === sourceProject),
        usedAt: threadRecentUse(input.threadOpens.recency(thread)),
      };
    })
    .filter(({ rank }) => rank > 0);
  return candidates
    .sort(
      (left, right) =>
        right.rank - left.rank ||
        right.sameProject - left.sameProject ||
        right.usedAt - left.usedAt,
    )
    .slice(0, MOST_TARGETS)
    .map(({ thread, projectTitle }) => ({ thread, projectTitle }));
}
