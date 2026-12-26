import { lstatSync, mkdirSync, realpathSync, type PathLike, type StatOptions } from 'node:fs';
import { lstat, mkdtemp, realpath, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { above, observedVolume } = vi.hoisted(() => {
  // A file system whose IDs sit above 2^53, as NTFS file IDs often do. Every ID it answers is odd
  // there: an exact read gives the ID and a number read the nearest double, so the two never spell
  // the same identity. Both stand for the ID the entry really has. The real number read is already
  // rounded when that ID is large, so a number read built on it would name another directory.
  const offset = BigInt(2 ** 53);
  const exactId = (ino: bigint) => ino * BigInt(2) + offset + BigInt(1);
  return {
    above: <T extends { ino: number | bigint }>(stats: T, exact: bigint): T =>
      Object.assign(Object.create(Object.getPrototypeOf(stats)), stats, {
        ino: typeof stats.ino === 'bigint' ? exactId(exact) : Number(exactId(exact)),
      }),
    observedVolume: { observeStorageVolume: vi.fn(async () => ({ status: 'observed', volumeId: 'volume-test' })) },
  };
});

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return {
    ...actual,
    // A sync read throws for a missing entry instead of answering undefined.
    lstatSync: ((file: PathLike, options?: StatOptions) =>
      above(
        actual.lstatSync(file, options) as { ino: number | bigint },
        actual.lstatSync(file, { bigint: true }).ino,
      )) as typeof actual.lstatSync,
  };
});
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  const raised = (read: Promise<{ ino: number | bigint }>, exact: Promise<{ ino: bigint }>) =>
    Promise.all([read, exact]).then(([stats, id]) => above(stats, id.ino));
  return {
    ...actual,
    lstat: ((file: PathLike, options?: StatOptions) =>
      raised(actual.lstat(file, options), actual.lstat(file, { bigint: true }))) as typeof actual.lstat,
    stat: ((file: PathLike, options?: StatOptions) =>
      raised(actual.stat(file, options), actual.stat(file, { bigint: true }))) as typeof actual.stat,
  };
});
// The pinned step is a child process that reports numbers. The stand-in reports what that process
// would report under this file system.
vi.mock('@/lib/worktree/materialization-leaf-io', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/worktree/materialization-leaf-io')>(),
  ensurePinnedWorkspaceDirectory: async (workspace: string, _identity: unknown, relativePath: string) => {
    const target = path.join(workspace, relativePath);
    mkdirSync(target, { recursive: true });
    const { dev, ino } = lstatSync(target);
    return { canonicalPath: realpathSync(target), device: dev, inode: ino, volumeId: 'volume-test' };
  },
}));
vi.mock('@/lib/workspace/storage-admission', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/workspace/storage-admission')>(),
  ...observedVolume,
}));
vi.mock('@/lib/worktree/storage-telemetry', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/worktree/storage-telemetry')>(),
  ...observedVolume,
}));

import {
  assertManagedWorktreeMaterializationBoundary,
  observeManagedWorktreeRootIdentity,
  resolveWorktreeRootLayout,
} from './root-layout';

describe('worktree root and base identities', () => {
  const created: string[] = [];
  let repoRoot: string;

  beforeEach(async () => {
    repoRoot = await realpath(await mkdtemp(path.join(os.tmpdir(), 'o8-root-identity-repo-')));
    created.push(repoRoot, await realpath(await mkdtemp(path.join(os.tmpdir(), 'o8-root-identity-data-'))));
    process.env.CORTEX_IDE_DATA_DIR = created[1];
    delete process.env.O8_WORKTREE_ROOT;
  });

  afterEach(async () => {
    delete process.env.CORTEX_IDE_DATA_DIR;
    for (const directory of created.splice(0)) await rm(directory, { recursive: true, force: true });
  });

  it('name the directory an exact read names when its ID does not fit a number', async () => {
    const root = await observeManagedWorktreeRootIdentity(repoRoot);
    expect(root.inode).toBe((await stat(root.canonicalPath, { bigint: true })).ino.toString());

    const base = await assertManagedWorktreeMaterializationBoundary(repoRoot, 'volume-test', root);
    expect(base.inode).toBe((await lstat(resolveWorktreeRootLayout(repoRoot).primaryBase, { bigint: true })).ino.toString());
    // The two reads really disagree here; otherwise this case would prove nothing.
    expect(String((await lstat(resolveWorktreeRootLayout(repoRoot).primaryBase)).ino)).not.toBe(base.inode);
  });
});
