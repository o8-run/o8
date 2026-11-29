import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ resolve: vi.fn(), exec: vi.fn() }));
vi.mock('./cli-resolver', () => ({ resolveCli: h.resolve }));
vi.mock('node:util', async (importOriginal) => ({
  ...await importOriginal<typeof import('node:util')>(), promisify: () => h.exec,
}));
import { parseAntigravityUsage, readAntigravityCapacity } from './antigravity-capacity';

// The shape `agy -p "/usage" --output-format json` printed on 2026-11-29 (CLI 1.5.17).
const usage = JSON.stringify({
  status: 'SUCCESS',
  response: 'Gemini Models\tWeekly Limit Remaining\t44%\n',
  command: { name: 'usage', data: { groups: [
    { name: 'Gemini Models', buckets: [
      { id: 'gemini-weekly', name: 'Weekly Limit Remaining', window: 'weekly', remaining_fraction: 0.44, reset_time: '2026-12-04T14:14:03Z' },
      { id: 'gemini-5h', name: 'Five Hour Limit Remaining', window: '5h', remaining_fraction: 0.75, reset_time: '2026-11-29T18:12:35Z' },
    ] },
    { name: 'Claude and GPT models', buckets: [
      { id: '3p-weekly', name: 'Weekly Limit Remaining', window: 'weekly', remaining_fraction: 1, reset_time: '2026-12-06T13:54:22Z' },
      { id: '3p-5h', name: 'Five Hour Limit Remaining', window: '5h', remaining_fraction: 1 },
    ] },
  ] } },
});

beforeEach(() => {
  h.resolve.mockReset().mockResolvedValue({ path: '/fixture/agy' });
  h.exec.mockReset().mockResolvedValue({ stdout: usage });
});

describe('Antigravity limit windows', () => {
  it('reads every window from the usage command without sending a prompt to a model', async () => {
    const capacity = await readAntigravityCapacity();
    expect(h.resolve).toHaveBeenCalledWith({ runtimeId: 'antigravity', binaryName: 'agy', envOverride: 'O8_ANTIGRAVITY_BIN' });
    expect(h.exec).toHaveBeenCalledWith(
      '/fixture/agy',
      ['-p', '/usage', '--output-format', 'json', '--print-timeout', '6s'],
      expect.objectContaining({ timeout: 7_000 }),
    );
    expect(capacity).toMatchObject({ runtime: 'antigravity', status: 'available', source: 'structured-cli', confidence: 'exact' });
    expect(capacity.buckets.map(({ id, label, resetsAt }) => ({ id, label, resetsAt }))).toEqual([
      { id: 'gemini-weekly', label: 'Gemini week', resetsAt: '2026-12-04T14:14:03.000Z' },
      { id: 'gemini-5h', label: 'Gemini 5h', resetsAt: '2026-11-29T18:12:35.000Z' },
      { id: '3p-weekly', label: 'Claude + GPT week', resetsAt: '2026-12-06T13:54:22.000Z' },
      { id: '3p-5h', label: 'Claude + GPT 5h', resetsAt: null },
    ]);
    expect(capacity.buckets[0]!.usedRatio).toBeCloseTo(0.56);
    expect(capacity.buckets[2]!.usedRatio).toBe(0);
  });

  it('keeps a window whose remaining share is missing or out of range readable', () => {
    const buckets = parseAntigravityUsage(JSON.stringify({ command: { data: { groups: [{ name: 'Gemini Models', buckets: [
      { id: 'a', window: 'weekly' },
      { id: 'b', window: '5h', remaining_fraction: -0.2 },
      { id: 'c', window: '5h', remaining_fraction: 1.4 },
    ] }] } } }));
    expect(buckets?.map(bucket => bucket.usedRatio)).toEqual([null, 1, 0]);
  });

  it('reports unreadable output as malformed and carries none of it forward', async () => {
    h.exec.mockResolvedValue({ stdout: 'Please sign in: private-account-marker' });
    const capacity = await readAntigravityCapacity();
    expect(capacity).toMatchObject({ status: 'malformed', reason: 'usage_output_unreadable', buckets: [] });
    expect(JSON.stringify(capacity)).not.toContain('private-account-marker');
  });

  it('reports a missing CLI, a failed sign-in or a timeout as unavailable', async () => {
    h.exec.mockRejectedValue(new Error('private-provider-error'));
    const failed = await readAntigravityCapacity();
    expect(failed).toMatchObject({ status: 'unavailable', reason: 'usage_command_failed' });
    expect(JSON.stringify(failed)).not.toContain('private-provider-error');
    h.resolve.mockRejectedValue(new Error('not installed'));
    await expect(readAntigravityCapacity()).resolves.toMatchObject({ status: 'unavailable' });
  });

  it('reports an account with no windows as unavailable', async () => {
    h.exec.mockResolvedValue({ stdout: JSON.stringify({ command: { data: { groups: [] } } }) });
    await expect(readAntigravityCapacity()).resolves.toMatchObject({ status: 'unavailable', reason: 'no_limit_windows_reported' });
  });
});
