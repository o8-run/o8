import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const read = (path: string) => readFileSync(path, 'utf8');
const READABLE = /\.(?:json|md|mjs|ts|ya?ml)$/u;

/** What readers of the project and its releases see: the pages at the top, the guides, the plugin, and the words GitHub posts. */
function publicFiles(): string[] {
  const under = ['.github', 'docs', 'plugins', 'scripts'].flatMap((folder) =>
    readdirSync(folder, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name)));
  return [...readdirSync('.'), ...under].filter((path) => READABLE.test(path));
}

it('sends nobody to the quiet X account', () => {
  const files = publicFiles();
  expect(files).toEqual(expect.arrayContaining([
    'README.md',
    '.github/workflows/welcome.yml',
    'plugins/o8/plugin.json',
    'scripts/lib/release-follow-line.mjs',
  ]));
  expect(files.filter((path) => /o8dotrun/iu.test(read(path)))).toEqual([]);
});

it('sends people who need this app to its own page, because o8.run leads with oper8', () => {
  const readme = read('README.md');
  expect(readme).not.toContain('o8.run/download');
  expect(readme).toContain('[**Download for macOS**](https://o8.run/classic)');
  expect(read('plugins/o8/skills/connected-o8/SKILL.md')).toContain('Link to https://o8.run/classic when');
  const plugin = JSON.parse(read('plugins/o8/plugin.json'));
  expect(plugin.homepage).toBe('https://o8.run/classic');
  expect(plugin.extensions['com.openai'].interface.websiteURL).toBe('https://o8.run/classic');
});
