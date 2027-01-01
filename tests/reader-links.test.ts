import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const read = (path: string) => readFileSync(path, 'utf8');

it('sends nobody to the quiet X account', () => {
  const found = spawnSync('git', ['grep', '-lIi', 'o8dot' + 'run', '--', '.'], { encoding: 'utf8' });
  // 1 is git's answer for "no match"; anything else means it found some or could not look.
  expect([found.stdout, found.status]).toEqual(['', 1]);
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
