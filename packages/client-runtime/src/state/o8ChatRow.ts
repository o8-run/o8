import type { EnvironmentId, ThreadId } from "@oper8/contracts/baseSchemas";
import type { ScopedProjectRef } from "@oper8/contracts/environment";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";

import { scopedThreadKey, scopeThreadRef } from "../environment/scoped.ts";
import { minuteAtom } from "./minuteAtom.ts";
import type { EnvironmentThreadShell } from "./models.ts";
import { partitionThreadList, threadListInboxReturns } from "./threadList.ts";
import { resolveThreadRequest } from "./threadStatus.ts";

export interface O8RowChat {
  readonly key: string;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly title: string;
  readonly needsYou: boolean;
}

export type O8ChatRow = ReadonlyArray<O8RowChat>;

type ProjectFolder = { readonly memberProjectRefs: ReadonlyArray<ScopedProjectRef> };

const NO_CHATS: O8ChatRow = [];

const keyOf = (thread: EnvironmentThreadShell) =>
  scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));

function byFolder(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  folders: ReadonlyArray<ProjectFolder>,
) {
  const rank = new Map(
    folders.flatMap((folder, index) =>
      folder.memberProjectRefs.map(
        (ref) => [`${ref.environmentId}:${ref.projectId}`, index] as const,
      ),
    ),
  );
  const rankOf = (thread: EnvironmentThreadShell) =>
    rank.get(`${thread.environmentId}:${thread.projectId}`) ?? folders.length;
  return [...threads].sort((left, right) => rankOf(left) - rankOf(right));
}

/** Back between the chats it stood between, so a chat that finishes does not move its neighbours. */
function keepPlace(others: O8ChatRow, open: O8RowChat, previous: O8ChatRow) {
  const was = previous.findIndex((chat) => chat.key === open.key);
  if (was === -1) return null;
  const indexOf = (chat: O8RowChat) => others.findIndex((other) => other.key === chat.key);
  const left = previous.slice(0, was).findLast((chat) => indexOf(chat) !== -1);
  const right = previous.slice(was + 1).find((chat) => indexOf(chat) !== -1);
  const at = left ? indexOf(left) + 1 : right ? indexOf(right) : null;
  return at === null ? null : [...others.slice(0, at), open, ...others.slice(at)];
}

/** The open chat with the working chats and the ones that need the owner, in the list's order. */
export function o8ChatRow(input: {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly openKey: string;
  readonly previous?: O8ChatRow | undefined;
  readonly now: string;
  readonly workingShelfEnabled: boolean;
  /** Set while the list shows its chats in project folders. */
  readonly projectFolders?: ReadonlyArray<ProjectFolder> | null;
  readonly queuedThreadKeys?: ReadonlySet<string>;
  readonly isWorking: (thread: EnvironmentThreadShell) => boolean;
  readonly inboxReturnAt?: (thread: EnvironmentThreadShell) => number | undefined;
}): O8ChatRow {
  const { openKey, isWorking } = input;
  const openThread = input.threads.find((thread) => keyOf(thread) === openKey);
  if (openThread === undefined) return NO_CHATS;
  const toChat = (thread: EnvironmentThreadShell): O8RowChat => ({
    key: keyOf(thread),
    environmentId: thread.environmentId,
    threadId: thread.id,
    title: thread.title,
    needsYou: resolveThreadRequest(thread) !== null,
  });
  const isBusy = (thread: EnvironmentThreadShell) =>
    resolveThreadRequest(thread) !== null || isWorking(thread);
  const open = toChat(openThread);
  // Most chats rest, so the sort is skipped when there is nowhere to go.
  if (!input.threads.some((thread) => thread !== openThread && isBusy(thread))) return [open];

  const folders = input.projectFolders ?? null;
  const list = partitionThreadList({
    threads: input.threads,
    now: input.now,
    workingShelfEnabled: input.workingShelfEnabled && folders === null,
    sortActiveBySend: folders !== null,
    queuedThreadKeys: input.queuedThreadKeys,
    isWorking,
    inboxReturnAt: input.inboxReturnAt,
  });
  const listed = [
    ...list.pinnedThreads,
    ...(folders === null ? list.activeThreads : byFolder(list.activeThreads, folders)),
    ...list.workingThreads,
  ].filter((thread) => thread === openThread || isBusy(thread));
  const others = listed.filter((thread) => thread !== openThread).map(toChat);
  const kept =
    input.previous && !isBusy(openThread) ? keepPlace(others, open, input.previous) : null;
  if (kept !== null) return kept;
  return listed.includes(openThread) ? listed.map(toChat) : [open, ...others];
}

const sameRow = (left: O8ChatRow, right: O8ChatRow) =>
  left.length === right.length &&
  left.every((chat, index) => {
    const other = right[index]!;
    return chat.key === other.key && chat.title === other.title && chat.needsYou === other.needsYou;
  });

/** Counts the chats that came back to the list. Its own atom, so a new row does not subscribe again. */
const inboxVersionAtom = Atom.make((get) => {
  get.addFinalizer(
    threadListInboxReturns.subscribe(() => get.setSelf(threadListInboxReturns.getSnapshot())),
  );
  return threadListInboxReturns.getSnapshot();
}).pipe(Atom.setIdleTTL(0));

/** The row for one open chat. It holds its place in the row for as long as the chat stays open. */
export function createO8ChatRowAtom(input: {
  readonly threadShellsAtom: Atom.Atom<ReadonlyArray<EnvironmentThreadShell>>;
  readonly queuedThreadKeysAtom: Atom.Atom<ReadonlySet<string>>;
  readonly workingShelfEnabledAtom: Atom.Atom<boolean>;
  readonly projectFoldersAtom: Atom.Atom<ReadonlyArray<ProjectFolder> | null>;
}) {
  return Atom.family((openKey: string) =>
    Atom.make((get): O8ChatRow => {
      const previous = Option.getOrUndefined(get.self<O8ChatRow>());
      const threads = get(input.threadShellsAtom);
      const projectFolders = get(input.projectFoldersAtom);
      const workingShelfEnabled = get(input.workingShelfEnabledAtom);
      get(inboxVersionAtom);
      const inbox = threadListInboxReturns.observe(
        workingShelfEnabled && projectFolders === null ? threads : null,
      );
      const row = o8ChatRow({
        threads,
        openKey,
        previous,
        now: get(minuteAtom),
        workingShelfEnabled,
        projectFolders,
        queuedThreadKeys: get(input.queuedThreadKeysAtom),
        isWorking: inbox.isWorking,
        inboxReturnAt: inbox.returnedAt,
      });
      return previous && sameRow(previous, row) ? previous : row;
    }).pipe(Atom.setIdleTTL(0), Atom.withLabel(`o8-chat-row:${openKey}`)),
  );
}
