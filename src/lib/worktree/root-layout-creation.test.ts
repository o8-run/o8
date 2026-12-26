import { lstatSync, realpathSync } from 'node:fs';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { observeManagedWorktreeRootIdentity } from './root-layout';

// Nothing stands in for the creation here: it is a child process the caller talks to, and it runs.
describe('the creation of an explicit worktree root', () => {
  const created: string[] = [];
  let parent: string;

  beforeEach(async () => {
    // The data directory stays the one the test setup isolates: files of the product left open in
    // this one could not be removed on Windows.
    parent = await realpath(await mkdtemp(path.join(os.tmpdir(), 'o8-root-creation-')));
    created.push(parent);
    // Given as a path that does not exist yet, under a directory that does.
    process.env.O8_WORKTREE_ROOT = path.join(parent, 'worktrees');
  });

  afterEach(async () => {
    delete process.env.O8_WORKTREE_ROOT;
    for (const directory of created.splice(0)) await rm(directory, { recursive: true, force: true });
  });

  it('ends with the directory made, named by what the disk answers for it', async () => {
    const identity = await observeManagedWorktreeRootIdentity(parent);

    // The caller holds the identity as strings of what it read as numbers, so the directory is
    // read as numbers here too. How a file ID above 2^53 is spelled is a separate matter.
    const made = lstatSync(path.join(parent, 'worktrees'));
    expect(made.isDirectory()).toBe(true);
    expect(identity.canonicalPath).toBe(realpathSync.native(path.join(parent, 'worktrees')));
    expect(Number(identity.device)).toBe(made.dev);
    expect(Number(identity.inode)).toBe(made.ino);
  }, 30_000);
});
