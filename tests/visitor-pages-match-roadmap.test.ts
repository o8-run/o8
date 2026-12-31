import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(__dirname, '..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');

// What someone reads before they decide to help, and the standard maintainers follow.
const PAGES = [
  'README.md',
  'CONTRIBUTING.md',
  'SECURITY.md',
  'docs/README.md',
  'docs/internals/runtime-adapter-contract.md',
  'docs/operations/github-operating-standard.md',
  '.github/ISSUE_TEMPLATE/config.yml',
];

const CONTRADICTIONS: Array<[string, RegExp]> = [
  ['sends people to a list of claimable issues', /\bclaimable\b/i],
  ['sends people to a help-wanted list', /help[ +-]wanted|how to help/i],
  ['promises round-the-clock development', /24\/7|around the clock|changes all day/i],
  ['invites a new adapter', /^- (?:\*\*Runtime adapters\*\*|A new runtime adapter)|Adding a runtime is|recipe for adding another|does not support yet\. Pick/im],
  ['keeps roadmap rows', /roadmap row|open arc/i],
  ['calls work tracked in one issue', /is tracked in \[issue/i],
];

describe('pages for visitors match the roadmap', () => {
  it('the roadmap plans no features here', () => {
    expect(read('ROADMAP.md')).toContain('No features are planned here.');
  });

  it.each(PAGES)('%s asks for nothing the roadmap rules out', (path) => {
    const text = read(path);
    expect(CONTRADICTIONS.filter(([, pattern]) => pattern.test(text)).map(([claim]) => claim)).toEqual([]);
  });

  it('the README and the contributor guide name the work that is still taken', () => {
    for (const path of ['README.md', 'CONTRIBUTING.md']) {
      expect(read(path), path).toContain('bug fixes, security fixes and dependency updates');
    }
  });

  it('offers no form for a feature request', () => {
    const forms = readdirSync(join(root, '.github/ISSUE_TEMPLATE'));
    expect(forms.filter((name) => /feature/i.test(name))).toEqual([]);
    expect(existsSync(join(root, '.github/ISSUE_TEMPLATE/bug_report.yml'))).toBe(true);
  });
});
