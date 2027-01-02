import type { EnvironmentId, ProjectId } from "@oper8/contracts/baseSchemas";
import type { ScopedThreadRef } from "@oper8/contracts/environment";

import { threadKey } from "./entities.ts";
import type { EnvironmentThreadShell } from "./models.ts";
import { workingSince } from "./o8StartPage.ts";
import { isThreadWorking } from "./threadInbox.ts";
import { effectiveSnoozed } from "./threadSettled.ts";
import { resolveThreadActivityTimestamp } from "./threadSort.ts";

export interface O8ListedChat {
  readonly key: string;
  readonly thread: ScopedThreadRef;
  readonly title: string;
  readonly working: boolean;
  /** Since when it works, or when something last happened in it. */
  readonly at: string | null;
}

export interface O8ProjectChats<Group> {
  readonly group: Group;
  /** Those at work first, the longest at it on top, and then the latest. Never empty. */
  readonly chats: ReadonlyArray<O8ListedChat>;
}

interface GroupOfProjects {
  readonly memberProjectRefs: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly projectId: ProjectId;
  }>;
}

const byTime = (left: O8ListedChat, right: O8ListedChat) =>
  (left.at ?? "").localeCompare(right.at ?? "");

/** The projects somebody works in, in their own order, and the others, the latest first. */
export function o8ProjectChats<Group extends GroupOfProjects>(input: {
  readonly groups: ReadonlyArray<Group>;
  readonly shells: ReadonlyArray<EnvironmentThreadShell>;
  readonly now: string;
  /** How many chats of a project are listed. Chats at work always are. */
  readonly most: number;
}): {
  readonly working: ReadonlyArray<O8ProjectChats<Group>>;
  readonly earlier: ReadonlyArray<O8ProjectChats<Group>>;
} {
  const chatsOf = new Map<string, Array<O8ListedChat>>();
  for (const shell of input.shells) {
    if (shell.archivedAt !== null || effectiveSnoozed(shell, { now: input.now })) continue;
    const thread = { environmentId: shell.environmentId, threadId: shell.id };
    const working = isThreadWorking(shell);
    const at = working ? workingSince(shell) : resolveThreadActivityTimestamp(shell);
    const project = `${shell.environmentId}:${shell.projectId}`;
    const chat = { key: threadKey(thread), thread, title: shell.title, working, at };
    const chats = chatsOf.get(project);
    if (chats) chats.push(chat);
    else chatsOf.set(project, [chat]);
  }
  const projects = input.groups.flatMap((group): ReadonlyArray<O8ProjectChats<Group>> => {
    const all = group.memberProjectRefs.flatMap(
      (ref) => chatsOf.get(`${ref.environmentId}:${ref.projectId}`) ?? [],
    );
    if (all.length === 0) return [];
    const working = all.filter((chat) => chat.working).sort(byTime);
    const resting = all.filter((chat) => !chat.working).sort((left, right) => byTime(right, left));
    const room = Math.max(0, input.most - working.length);
    return [{ group, chats: [...working, ...resting.slice(0, room)] }];
  });
  return {
    working: projects.filter(({ chats }) => chats[0]?.working),
    earlier: projects
      .filter(({ chats }) => !chats[0]?.working)
      .sort((left, right) => byTime(right.chats[0]!, left.chats[0]!)),
  };
}
