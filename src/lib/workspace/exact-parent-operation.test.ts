import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const { answers } = vi.hoisted(() => ({ answers: { stdout: '' } }));

// The child of an exact parent operation answers on stdout. No child runs here: it answers what the
// child would print for a directory of an NTFS volume, whose 64-bit file ID a JS number holds
// rounded.
vi.mock('@/lib/providers/child-process', () => ({
  spawn: vi.fn(),
  execFile: Object.assign(vi.fn(), {
    [Symbol.for('nodejs.util.promisify.custom')]: async (_command: string, _args: string[]) => ({ stdout: answers.stdout }),
  }),
}));

import { createExactChildDirectory, readExactChildFile } from './exact-parent-operation';

const parentPath = path.resolve('exact-parent-fixture');
const child = path.join(parentPath, 'child');
const parent = { canonicalPath: parentPath, device: 1380463007, inode: 18014398511578264, volumeId: 'device:1380463007' };

describe('exact parent operation receipts', () => {
  const platform = process.platform;

  afterEach(() => {
    Object.defineProperty(process, 'platform', { value: platform, configurable: true });
  });

  it('accept the file ID of an NTFS directory, which a JS number holds rounded', async () => {
    // Windows is where such an ID is answered, and the only platform where the receipt check lets it through.
    Object.defineProperty(process, 'platform', { value: 'win32' });
    const created = { device: 1380463007, inode: 18014398511578264 };
    answers.stdout = JSON.stringify(created);
    await expect(createExactChildDirectory(parentPath, parent, child)).resolves.toEqual(created);
    // The exact ID was one less; that is what the number could not keep.
    expect(Number.isSafeInteger(created.inode)).toBe(false);

    answers.stdout = JSON.stringify({ contents: 'kept', ...created });
    await expect(readExactChildFile(parentPath, parent, child)).resolves.toEqual({
      contents: 'kept',
      identity: created,
    });
  });

  it('still refuse that ID where file IDs fit a number', async () => {
    Object.defineProperty(process, 'platform', { value: 'linux' });
    answers.stdout = JSON.stringify({ device: 1380463007, inode: 18014398511578264 });
    await expect(createExactChildDirectory(parentPath, parent, child)).rejects.toThrow('invalid directory receipt');
    await expect(readExactChildFile(parentPath, parent, child)).rejects.toThrow('invalid receipt');
  });

  it.each([
    ['a fraction', 1.5],
    ['text', '12'],
    ['nothing', null],
  ])('still refuse a receipt whose inode is %s', async (_kind, inode) => {
    answers.stdout = JSON.stringify({ device: 1380463007, inode });
    await expect(createExactChildDirectory(parentPath, parent, child)).rejects.toThrow('invalid directory receipt');
    await expect(readExactChildFile(parentPath, parent, child)).rejects.toThrow('invalid receipt');
  });
});
