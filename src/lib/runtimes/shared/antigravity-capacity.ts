import { execFile } from '@/lib/providers/child-process';
import os from 'node:os';
import { promisify } from 'node:util';

import type { RuntimeCapacityBucket, RuntimeCapacitySnapshot } from '../types';
import { resolveCli } from './cli-resolver';
import { cliInvocation } from './cli-spawn';

const execFileAsync = promisify(execFile);

// The capacity service gives each adapter 8 seconds; stay inside it.
const USAGE_TIMEOUT_MS = 7_000;

function unavailable(reason: string, status: 'unavailable' | 'malformed' = 'unavailable'): RuntimeCapacitySnapshot {
  return {
    runtime: 'antigravity', identityId: null, status, reason,
    observedAt: null, source: null, confidence: null, buckets: [],
  };
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

// "Gemini Models" and "Claude and GPT models" become "Gemini" and "Claude + GPT".
function groupLabel(name: string): string {
  return name.replace(/\s+models$/i, '').replace(/\s+and\s+/gi, ' + ').trim();
}

function windowLabel(window: unknown, id: string): string {
  if (window === 'weekly') return 'week';
  return typeof window === 'string' && window.trim() ? window.trim() : id;
}

/** The limit windows in the JSON that `agy -p "/usage"` prints. */
export function parseAntigravityUsage(stdout: string): RuntimeCapacityBucket[] | null {
  let parsed: unknown;
  try { parsed = JSON.parse(stdout); } catch { return null; }
  const groups = record(record(record(parsed)?.command)?.data)?.groups;
  if (!Array.isArray(groups)) return null;
  const buckets: RuntimeCapacityBucket[] = [];
  for (const rawGroup of groups) {
    const group = record(rawGroup);
    if (!group || typeof group.name !== 'string' || !Array.isArray(group.buckets)) continue;
    for (const rawBucket of group.buckets) {
      const bucket = record(rawBucket);
      if (!bucket || typeof bucket.id !== 'string') continue;
      const remaining = bucket.remaining_fraction;
      const usedRatio = typeof remaining === 'number' && Number.isFinite(remaining)
        ? Math.min(1, Math.max(0, 1 - remaining))
        : null;
      const resetMs = typeof bucket.reset_time === 'string' ? Date.parse(bucket.reset_time) : Number.NaN;
      buckets.push({
        id: bucket.id,
        label: `${groupLabel(group.name)} ${windowLabel(bucket.window, bucket.id)}`,
        usedRatio,
        used: null,
        unit: null,
        remaining: null,
        resetsAt: Number.isFinite(resetMs) ? new Date(resetMs).toISOString() : null,
        expiresAt: null,
      });
    }
  }
  return buckets;
}

/** Ask the installed CLI for the signed-in account's limit windows. No model call is made. */
export async function readAntigravityCapacity(): Promise<RuntimeCapacitySnapshot> {
  let stdout: string;
  try {
    const binaryPath = (await resolveCli({
      runtimeId: 'antigravity', binaryName: 'agy', envOverride: 'O8_ANTIGRAVITY_BIN',
    })).path;
    const invocation = cliInvocation(binaryPath, ['-p', '/usage', '--output-format', 'json', '--print-timeout', '6s']);
    ({ stdout } = await execFileAsync(invocation.command, invocation.args, {
      timeout: USAGE_TIMEOUT_MS, maxBuffer: 256 * 1024, cwd: os.tmpdir(),
    }));
  } catch {
    // Not installed, not signed in, or the provider did not answer.
    return unavailable('usage_command_failed');
  }
  const buckets = parseAntigravityUsage(stdout);
  if (!buckets) return unavailable('usage_output_unreadable', 'malformed');
  if (!buckets.length) return unavailable('no_limit_windows_reported');
  return {
    runtime: 'antigravity', identityId: null, status: 'available', reason: null,
    observedAt: new Date().toISOString(), source: 'structured-cli', confidence: 'exact', buckets,
  };
}
