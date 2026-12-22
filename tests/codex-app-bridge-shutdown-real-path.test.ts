import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { codexAppBridgeLaunch } from '@/lib/codex/app-bridge-launch';
import { writeCodexAppBridgeSpec } from '@/lib/codex/app-bridge-spec';

// npm installs a global CLI on Windows as a .cmd shim. Behind it the app-server is a grandchild
// of the bridge, and child.kill() reached cmd.exe alone, so the app-server outlived every turn.
// The case runs one real turn through the bridge and then asks whether the process that answered
// it is still there.
describe.skipIf(process.platform !== 'win32')('the codex bridge ends what it starts on Windows', () => {
  let root = '';

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'o8-codex-bridge-end-'));
    // Enough of app-server for one turn: it answers the three requests and reports the turn
    // completed. It then stays alive the way a server does, until something ends it.
    writeFileSync(join(root, 'stand-in.mjs'), [
      "import { createInterface } from 'node:readline';",
      "process.stderr.write('O8_STANDIN_PID ' + process.pid + '\\n');",
      "const send = (value) => process.stdout.write(JSON.stringify(value) + '\\n');",
      "createInterface({ input: process.stdin }).on('line', (line) => {",
      '  let request;',
      '  try { request = JSON.parse(line); } catch { return; }',
      "  if (request.method === 'initialize') send({ id: request.id, result: {} });",
      "  else if (request.method === 'thread/start') send({ id: request.id, result: { thread: { id: 'thread-1' } } });",
      "  else if (request.method === 'turn/start') {",
      "    send({ id: request.id, result: { turn: { id: 'turn-1' } } });",
      "    send({ method: 'turn/completed', params: { threadId: 'thread-1', turn: { id: 'turn-1', status: 'completed' } } });",
      '  }',
      '});',
      'setInterval(() => {}, 1000);',
      '',
    ].join('\n'));
    // The shim npm writes for a global CLI on Windows.
    writeFileSync(join(root, 'codex.cmd'), ['@echo off', 'node "%~dp0stand-in.mjs" %*', ''].join('\r\n'));
  });

  afterAll(() => {
    if (root) rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  it('ends the app-server it started through the .cmd shim npm installs', async () => {
    const specPath = writeCodexAppBridgeSpec({
      codexBin: join(root, 'codex.cmd'), cwd: root, threadId: null, developerInstructions: null, message: 'one turn',
      imagePaths: [], model: 'stand-in', sandbox: 'read-only', serviceTier: null, config: {},
    }, root);
    const bridge = codexAppBridgeLaunch();
    const answer = await new Promise<{ code: number | null; types: string[]; stderr: string }>((resolve, reject) => {
      const child = spawn(bridge.command, [...bridge.args, specPath], { stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true });
      if (!child.stdout || !child.stderr) throw new Error('the bridge was started without pipes');
      const types: string[] = [];
      let stderr = '';
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (text: string) => {
        for (const line of text.split('\n')) {
          try {
            const type = (JSON.parse(line) as { type?: unknown }).type;
            if (typeof type === 'string') types.push(type);
          } catch { /* not a line of the bridge */ }
        }
      });
      child.stderr.setEncoding('utf8');
      child.stderr.on('data', (text: string) => { stderr += text; });
      child.once('error', reject);
      child.once('close', (code) => resolve({ code, types, stderr }));
    });
    expect(answer.code, answer.stderr).toBe(0);
    expect(answer.types).toContain('turn.completed');
    const pid = Number(/O8_STANDIN_PID (\d+)/.exec(answer.stderr)?.[1] ?? 0);
    expect(pid, answer.stderr).toBeGreaterThan(0);
    const running = (): boolean => {
      try { process.kill(pid, 0); return true; } catch { return false; }
    };
    try {
      let alive = true;
      for (let waited = 0; alive && waited < 5_000; waited += 100) {
        alive = running();
        if (alive) await new Promise((resolve) => setTimeout(resolve, 100));
      }
      expect(alive, `the app-server (pid ${pid}) is still running after the bridge ended`).toBe(false);
    } finally {
      // A failed expectation must not leave the stand-in behind.
      try { process.kill(pid); } catch { /* already gone */ }
    }
  }, 30_000);
});
