/**
 * A stand-in `claude` program, first (and alone) on PATH, so AI-deck code runs its real spawn path
 * without the real CLI. FAKE_MODE picks what it does; each print-mode run appends one JSON line
 * (its arguments, folder, settings file and pid) to FAKE_LOG.
 */
import fs from 'node:fs';
import path from 'node:path';
import { tempDir } from './helpers.js';

const SCRIPT = String.raw`
const fs = require('fs');
const path = require('path');
const argv = process.argv.slice(2);
const mode = process.env.FAKE_MODE || 'ok';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  if (argv.includes('--version')) {
    await sleep(Number(process.env.FAKE_VERSION_MS || 0));
    process.stdout.write('2.1.337 (Claude Code)\n');
    return;
  }
  let prompt = '';
  process.stdin.setEncoding('utf8');
  for await (const c of process.stdin) prompt += c;
  const at = argv.indexOf('--settings');
  let settings = null;
  try { settings = fs.readFileSync(path.resolve(argv[at + 1]), 'utf8'); } catch {}
  fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify({
    argv, cwd: process.cwd(), mode: fs.statSync(process.cwd()).mode & 0o777, settings,
    internal: process.env.COWAIT_INTERNAL, noMemory: process.env.CLAUDE_CODE_DISABLE_AUTO_MEMORY, pid: process.pid, prompt: prompt.length,
  }) + '\n');
  const cards = (n, zh) => JSON.stringify(Array.from({ length: n }, (_, i) => zh
    ? { q: '什么是第' + (i + 1) + '个分布式系统的一致性问题？', a: '这是一个关于共识、复制与分区容错的中文答案。' }
    : { q: 'Question ' + (i + 1) + '?', a: 'Answer ' + (i + 1) + '.' }));
  if (mode === 'ok') process.stdout.write(cards(3));
  else if (mode === 'stdout-error') {
    process.stdout.write('OAuth token has expired · Please run /login\n');
    process.exitCode = 1;
  } else if (mode === 'chunks') {
    // A Chinese answer in pieces that split characters, as a pipe may deliver it.
    const buf = Buffer.from(cards(12, true), 'utf8');
    for (let i = 0; i < buf.length; i += 7) {
      process.stdout.write(buf.subarray(i, i + 7));
      await sleep(1);
    }
  } else if (mode === 'hang') {
    setInterval(() => {}, 1000);
  } else if (mode === 'fail-slow') {
    await sleep(Number(process.env.FAKE_DELAY_MS || 300));
    process.stderr.write('API Error: 529 overloaded\n');
    process.exitCode = 1;
  }
})();
`;

export interface FakeClaude {
  dir: string;
  log: string;
  calls: () => any[];
  restore: () => void;
}

/** Put a stand-in `claude` alone on PATH (plus the system folder) until `restore()`. */
export function fakeClaude(mode: string, extraEnv: Record<string, string> = {}): FakeClaude {
  const dir = tempDir('fake-claude-');
  const log = path.join(dir, 'calls.jsonl');
  const script = path.join(dir, 'fake.cjs');
  fs.writeFileSync(script, SCRIPT);
  if (process.platform === 'win32') {
    fs.writeFileSync(path.join(dir, 'claude.cmd'), `@"${process.execPath}" "${script}" %*\r\n`);
  } else {
    const bin = path.join(dir, 'claude');
    fs.writeFileSync(bin, `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`);
    fs.chmodSync(bin, 0o755);
  }
  const env = { PATH: process.env.PATH, FAKE_MODE: process.env.FAKE_MODE, FAKE_LOG: process.env.FAKE_LOG, ...Object.fromEntries(Object.keys(extraEnv).map((k) => [k, process.env[k]])) };
  const system = process.platform === 'win32' ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32') : '/usr/bin:/bin';
  process.env.PATH = dir + path.delimiter + system;
  process.env.FAKE_MODE = mode;
  process.env.FAKE_LOG = log;
  Object.assign(process.env, extraEnv);
  return {
    dir,
    log,
    calls: () => {
      try {
        return fs
          .readFileSync(log, 'utf8')
          .split('\n')
          .filter(Boolean)
          .map((l) => JSON.parse(l));
      } catch {
        return [];
      }
    },
    restore: () => {
      for (const [k, v] of Object.entries(env)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    },
  };
}

/** Is a process still running? */
export function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
