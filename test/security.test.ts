import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { DEFAULT_CONFIG, type Config } from '../src/config.js';
import { safeText } from '../src/events.js';
import { parseCards, wholeCards } from '../src/learn/generate.js';
import { claudeCommand, complete } from '../src/learn/llm.js';
import { writeJsonAtomic } from '../src/fsutil.js';
import { shellFolders } from '../src/phone.js';
import { systemExe } from '../src/exepath.js';
import { tempDir, tempHome } from './helpers.js';

// Findings of the security review of the 2026-12-08 hardening pass.

const ESC = '\u001b';
const osc52 = `${ESC}]52;c;cm0gLXJmIH4=\u0007`;

describe('AI-written flashcards', () => {
  it('cannot put terminal escape sequences on screen (a repo comment can steer the model)', () => {
    const json = JSON.stringify([{ q: `What does ${osc52}this do?`, a: `Nothing${ESC}[2J.` }]);
    for (const cards of [parseCards(json), wholeCards(json)]) {
      expect(cards).toHaveLength(1);
      expect(cards[0].q + cards[0].a).not.toContain(ESC);
      expect(cards[0].q).toContain('␛');
    }
  });
});

describe('safeText', () => {
  it('neutralises bidi overrides, so a line reads the way the code runs (Trojan Source)', () => {
    const line = 'if (isAdmin) { ‮ } ⁦// check⁩ {';
    const out = safeText(line);
    expect(out).not.toMatch(/[‪-‮⁦-⁩]/);
    expect(out).toContain('if (isAdmin)');
  });

  it('keeps joiners that emoji and many scripts need', () => {
    expect(safeText('👩‍💻 ok')).toBe('👩‍💻 ok');
  });
});

describe('finding claude on Windows', () => {
  const cwd = process.cwd();
  afterEach(() => process.chdir(cwd));

  it('ignores a relative PATH entry, which would mean the current folder', () => {
    const repo = tempDir('cowait-planted-');
    fs.writeFileSync(path.join(repo, 'claude.exe'), '');
    process.chdir(repo);
    expect(claudeCommand('win32', { PATH: '.', PATHEXT: '.EXE' })).toBeNull();
    expect(claudeCommand('win32', { PATH: 'tools', PATHEXT: '.EXE' })).toBeNull();
  });
});

describe('the API key', () => {
  const ENV = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL'];
  let saved: Record<string, string | undefined>;
  beforeEach(() => {
    tempHome();
    saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
    for (const k of ENV) delete process.env[k];
  });
  afterEach(() => {
    for (const k of ENV) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });

  it('is never sent on to wherever a gateway redirects', async () => {
    const got: string[] = [];
    const other = http.createServer((req, res) => {
      got.push(String(req.headers['x-api-key'] ?? ''));
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ type: 'message', content: [{ type: 'text', text: '[{"q":"a","a":"b"}]' }], stop_reason: 'end_turn' }));
    });
    await new Promise<void>((r) => other.listen(0, '127.0.0.1', r));
    const otherUrl = `http://127.0.0.1:${(other.address() as AddressInfo).port}`;
    const gateway = http.createServer((req, res) => {
      res.writeHead(307, { location: `${otherUrl}${req.url}` });
      res.end();
    });
    await new Promise<void>((r) => gateway.listen(0, '127.0.0.1', r));
    try {
      process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${(gateway.address() as AddressInfo).port}`;
      process.env.ANTHROPIC_API_KEY = 'test-not-a-key';
      const api: Config = { ...DEFAULT_CONFIG, llm: 'anthropic' };
      await expect(complete('hi', api)).rejects.toThrow();
      expect(got).toEqual([]);
    } finally {
      await new Promise<void>((r) => gateway.close(() => r()));
      await new Promise<void>((r) => other.close(() => r()));
    }
  });
});

describe('settings files Cowait rewrites', () => {
  it.runIf(process.platform !== 'win32')('keep their permissions (a 0600 settings.json often holds API keys)', () => {
    const dir = tempDir('cowait-perm-');
    const file = path.join(dir, 'settings.json');
    fs.writeFileSync(file, '{}');
    fs.chmodSync(file, 0o600);
    writeJsonAtomic(file, { hooks: {} }, true);
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  });
});

describe('Windows tools', () => {
  it('the Desktop and Downloads lookup runs PowerShell by its full path', async () => {
    const bins: string[] = [];
    await shellFolders(async (bin) => {
      bins.push(bin);
      return { ok: false, out: '' } as any;
    });
    expect(bins).toEqual([systemExe('powershell')]);
  });
});
