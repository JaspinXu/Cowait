/**
 * Where AI flashcards come from: the Messages API (against a local stand-in server) and the
 * `claude` CLI (a stand-in program put first on PATH). Nothing here talks to Anthropic.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { DEFAULT_CONFIG, type Config } from '../src/config.js';
import { aiErrorText, claudeCommand, complete, detectProvider } from '../src/learn/llm.js';
import { generateCodebaseDeck, generateTopicDeck, parseCards } from '../src/learn/generate.js';
import { newState, pendingCards } from '../src/engine/state.js';
import { applyEvents } from '../src/engine/reducer.js';
import { tempDir, tempHome } from './helpers.js';
import { alive, fakeClaude } from './fakeclaude.js';

const ENV = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'ANTHROPIC_DEFAULT_HAIKU_MODEL'];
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

type Seen = { url: string; headers: http.IncomingHttpHeaders; body: any };
/** A stand-in for the Messages API: records each request and answers with `reply`. */
async function fakeApi(reply: (body: any) => { status?: number; json: unknown }) {
  const seen: Seen[] = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : {};
      seen.push({ url: req.url ?? '', headers: req.headers, body });
      const r = reply(body);
      res.writeHead(r.status ?? 200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(r.json));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}`, seen, close: () => new Promise<void>((r) => server.close(() => r())) };
}
const text = (t: string, stop = 'end_turn') => ({ json: { type: 'message', role: 'assistant', content: [{ type: 'text', text: t }], stop_reason: stop } });
const api: Config = { ...DEFAULT_CONFIG, llm: 'anthropic' };
const cards = (n: number) => JSON.stringify(Array.from({ length: n }, (_, i) => ({ q: `Question ${i + 1}?`, a: `Answer ${i + 1}.` })));

describe('AI flashcards through the Messages API', () => {
  it('goes to ANTHROPIC_BASE_URL, the endpoint Claude Code uses, not api.anthropic.com', async () => {
    const srv = await fakeApi(() => text(cards(2)));
    try {
      process.env.ANTHROPIC_BASE_URL = `${srv.url}/api/anthropic/`;
      process.env.ANTHROPIC_API_KEY = 'test-not-a-key';
      await complete('hi', api);
      expect(srv.seen).toHaveLength(1);
      expect(srv.seen[0].url).toBe('/api/anthropic/v1/messages');
      expect(srv.seen[0].headers['x-api-key']).toBe('test-not-a-key');
    } finally {
      await srv.close();
    }
  });

  it('sends ANTHROPIC_AUTH_TOKEN as a Bearer token, as gateways expect', async () => {
    const srv = await fakeApi(() => text(cards(2)));
    try {
      process.env.ANTHROPIC_BASE_URL = srv.url;
      process.env.ANTHROPIC_AUTH_TOKEN = 'test-token';
      await complete('hi', api);
      expect(srv.seen[0].headers.authorization).toBe('Bearer test-token');
      expect(srv.seen[0].headers['x-api-key']).toBeUndefined();
    } finally {
      await srv.close();
    }
  });

  it("asks a gateway for the model Claude Code maps Haiku to", async () => {
    const srv = await fakeApi(() => text(cards(2)));
    try {
      process.env.ANTHROPIC_BASE_URL = srv.url;
      process.env.ANTHROPIC_API_KEY = 'test-not-a-key';
      process.env.ANTHROPIC_DEFAULT_HAIKU_MODEL = 'glm-4.5-air';
      await complete('hi', api);
      expect(srv.seen[0].body.model).toBe('glm-4.5-air');
      // Effort is a Claude 5 setting: never sent to a model that may not know it.
      expect(srv.seen[0].body.output_config).toBeUndefined();
    } finally {
      await srv.close();
    }
  });

  it('an API error says how to use the claude CLI instead', async () => {
    const srv = await fakeApi(() => ({ status: 401, json: { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } } }));
    try {
      process.env.ANTHROPIC_BASE_URL = srv.url;
      process.env.ANTHROPIC_API_KEY = 'test-not-a-key';
      const e = await complete('hi', api).catch((x) => x);
      const shown = aiErrorText(e, 'en');
      expect(shown).toContain('401');
      expect(shown).toContain('invalid x-api-key');
      expect(shown).toContain('cowait config llm claude-cli');
    } finally {
      await srv.close();
    }
  });

  it('leaves room for 30 cards plus thinking, and asks Claude 5 models to think briefly', async () => {
    const srv = await fakeApi(() => text(cards(2)));
    try {
      process.env.ANTHROPIC_BASE_URL = srv.url;
      process.env.ANTHROPIC_API_KEY = 'test-not-a-key';
      await complete('hi', api);
      expect(srv.seen[0].body.max_tokens).toBe(16000);
      expect(srv.seen[0].body.output_config).toEqual({ effort: 'low' });
      await complete('hi', { ...api, model: 'claude-haiku-4-5' });
      expect(srv.seen[1].body.output_config).toBeUndefined();
    } finally {
      await srv.close();
    }
  });

  it('an answer cut off at max_tokens keeps the cards that came through whole', async () => {
    const whole = cards(3);
    const cut = whole.slice(0, -1) + ',{"q":"Question 4?","a":"Ans';
    const srv = await fakeApi(() => text('Here you go:\n' + cut, 'max_tokens'));
    try {
      process.env.ANTHROPIC_BASE_URL = srv.url;
      process.env.ANTHROPIC_API_KEY = 'test-not-a-key';
      const d = await generateTopicDeck('rust', 4, 'en', api);
      expect(d.cards.map((c) => c.q)).toEqual(['Question 1?', 'Question 2?', 'Question 3?']);
    } finally {
      await srv.close();
    }
  });

  it('an answer cut off before any card was whole says it was cut off', async () => {
    const srv = await fakeApi(() => text('[{"q":"Question 1?","a":"An', 'max_tokens'));
    try {
      process.env.ANTHROPIC_BASE_URL = srv.url;
      process.env.ANTHROPIC_API_KEY = 'test-not-a-key';
      const e = await generateTopicDeck('rust', 4, 'en', api).catch((x) => x);
      expect(aiErrorText(e, 'en')).toMatch(/cut off/i);
    } finally {
      await srv.close();
    }
  });

  it('a refusal says the model declined, not that the JSON was bad', async () => {
    const srv = await fakeApi(() => text('', 'refusal'));
    try {
      process.env.ANTHROPIC_BASE_URL = srv.url;
      process.env.ANTHROPIC_API_KEY = 'test-not-a-key';
      const e = await generateTopicDeck('rust', 4, 'en', api).catch((x) => x);
      expect(aiErrorText(e, 'en')).toMatch(/declined/i);
    } finally {
      await srv.close();
    }
  });

  it('titles a quiz on recent changes with the local time, not UTC', async () => {
    const srv = await fakeApi(() => text(cards(2)));
    const tz = process.env.TZ;
    try {
      process.env.TZ = 'Asia/Singapore';
      process.env.ANTHROPIC_BASE_URL = srv.url;
      process.env.ANTHROPIC_API_KEY = 'test-not-a-key';
      const s = newState();
      applyEvents(s, [{ t: Date.now(), k: 'tool', sid: 's', cwd: '/p', tool: 'Edit', edit: { file: '/p/a.ts', kind: 'edit', hunks: [{ old: 'a', new: 'b' }] } }]);
      const p = (n: number) => String(n).padStart(2, '0');
      const local = (d: Date) => `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
      const before = local(new Date());
      const d = await generateCodebaseDeck(pendingCards(s), 4, 'en', api);
      expect([`Recent changes · ${before}`, `Recent changes · ${local(new Date())}`]).toContain(d.title);
    } finally {
      if (tz === undefined) delete process.env.TZ;
      else process.env.TZ = tz;
      await srv.close();
    }
  });

  it('aborts an API request that hangs past timeoutMs with AiError("timeout")', async () => {
    const server = http.createServer((_req, _res) => {
      /* never responds */
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const { port } = server.address() as AddressInfo;
    try {
      process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${port}`;
      process.env.ANTHROPIC_API_KEY = 'test-not-a-key';
      const e = await complete('hi', api, { timeoutMs: 120 }).catch((x) => x);
      expect(e?.kind).toBe('timeout');
      expect(aiErrorText(e, 'en')).toMatch(/too long/i);
      expect(aiErrorText(e, 'zh')).toContain('耗时太久');
    } finally {
      server.closeAllConnections();
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it('refuses to write an empty deck when tidy drops every card', async () => {
    const srv = await fakeApi(() => text(JSON.stringify([{ q: '```', a: '```' }])));
    try {
      process.env.ANTHROPIC_BASE_URL = srv.url;
      process.env.ANTHROPIC_API_KEY = 'test-not-a-key';
      await expect(generateTopicDeck('empty', 3, 'en', api)).rejects.toThrow(/no usable cards/i);
    } finally {
      await srv.close();
    }
  });
});

describe('AI flashcards through the claude CLI', () => {
  const cli: Config = { ...DEFAULT_CONFIG, llm: 'claude-cli' };

  it('checking for the claude CLI does not freeze the panel while it answers', async () => {
    const fk = fakeClaude('ok', { FAKE_VERSION_MS: '800' });
    try {
      const t0 = Date.now();
      let firedAfter = Infinity;
      const tick = new Promise<void>((r) =>
        setTimeout(() => {
          firedAfter = Date.now() - t0;
          r();
        }, 20),
      );
      const p = await detectProvider(cli);
      await tick;
      expect(p).toBe('claude-cli');
      // The panel's 400 ms poll (and every key) runs on this thread: a 20 ms timer must not wait for claude.
      expect(firedAfter).toBeLessThan(400);
    } finally {
      fk.restore();
    }
  });

  it('runs claude -p with no tools, no MCP servers, no hooks and no saved session', async () => {
    const fk = fakeClaude('ok');
    try {
      const r = await complete('Write cards', cli);
      expect(parseCards(r.text)).toHaveLength(3);
      const [call] = fk.calls();
      const a: string[] = call.argv;
      expect(a[a.indexOf('--tools') + 1]).toBe('');
      expect(a).toContain('--strict-mcp-config');
      expect(a).toContain('--no-session-persistence');
      expect(a[a.indexOf('--setting-sources') + 1]).toBe('user');
      // No auto-memory either: Claude Code would otherwise make a memory folder for every temp folder.
      expect(JSON.parse(call.settings)).toEqual({ disableAllHooks: true, autoMemoryEnabled: false });
      expect(call.noMemory).toBe('1');
      expect(call.internal).toBe('1');
    } finally {
      fk.restore();
    }
  });

  it('runs claude -p in a fresh folder only you can open, removed afterwards', async () => {
    const fk = fakeClaude('ok');
    try {
      await complete('Write cards', cli);
      await complete('Write cards', cli);
      const [one, two] = fk.calls();
      expect(one.cwd).not.toBe(two.cwd);
      for (const c of [one, two]) {
        expect(path.resolve(c.cwd)).not.toBe(path.resolve(os.tmpdir()));
        expect(fs.existsSync(c.cwd)).toBe(false);
        if (process.platform !== 'win32') expect(c.mode).toBe(0o700);
      }
    } finally {
      fk.restore();
    }
  });

  it('shows the error claude printed on stdout, and says to sign in again', async () => {
    const fk = fakeClaude('stdout-error');
    try {
      const e = await complete('Write cards', cli).catch((x) => x);
      const shown = aiErrorText(e, 'en');
      expect(shown).toContain('OAuth token has expired');
      expect(shown).toContain('/login');
      expect(shown).not.toContain('exited with code');
    } finally {
      fk.restore();
    }
  });

  it('a Chinese answer that arrives split mid-character comes through intact', async () => {
    const fk = fakeClaude('chunks');
    try {
      const r = await complete('Write cards', cli);
      expect(r.text).not.toContain('�');
      expect(parseCards(r.text)).toHaveLength(12);
    } finally {
      fk.restore();
    }
  });

  it('a claude -p that runs too long is stopped, together with what it started', async () => {
    const fk = fakeClaude('hang');
    let pid = 0;
    try {
      const e = await complete('Write cards', cli, { timeoutMs: 1500 }).catch((x) => x);
      expect(aiErrorText(e, 'en')).toMatch(/too long/i);
      pid = fk.calls()[0].pid;
      const end = Date.now() + 5000;
      while (alive(pid) && Date.now() < end) await new Promise((r) => setTimeout(r, 50));
      expect(alive(pid)).toBe(false);
    } finally {
      if (pid && alive(pid)) process.kill(pid);
      fk.restore();
    }
  }, 20_000);
});

describe.runIf(process.platform === 'win32')('finding claude on Windows', () => {
  // Claude Code 2.x's npm shim (as installed by npm 11), and the older one that ran node itself.
  const npmShim = '@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\n"%dp0%\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe"   %*\r\n';
  const nodeShim =
    '@ECHO off\r\nSETLOCAL\r\nCALL :find_dp0\r\nIF EXIST "%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n) ELSE (\r\n  SET "_prog=node"\r\n)\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\@anthropic-ai\\claude-code\\cli.js" %*\r\n';
  const env = (...dirs: string[]) => ({ PATH: dirs.join(';'), PATHEXT: '.COM;.EXE;.BAT;.CMD' });
  const touch = (file: string, text = '') => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  };

  it('starts the claude.exe an npm shim points at, with no cmd.exe in between', () => {
    const npm = tempDir('npm-');
    touch(path.join(npm, 'claude.cmd'), npmShim);
    const exe = path.join(npm, 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe');
    touch(exe);
    expect(claudeCommand('win32', env(npm))).toEqual({ file: exe, shell: false });
  });

  it('runs a shim that starts node through cmd.exe, never node.exe with our arguments', () => {
    const npm = tempDir('npm-');
    touch(path.join(npm, 'claude.cmd'), nodeShim);
    touch(path.join(npm, 'node.exe'));
    expect(claudeCommand('win32', env(npm))).toEqual({ file: path.join(npm, 'claude.cmd'), shell: true });
  });

  it('takes the first claude on PATH, as the shell would', () => {
    const native = tempDir('native-');
    const npm = tempDir('npm-');
    touch(path.join(native, 'claude.exe'));
    touch(path.join(npm, 'claude.cmd'), nodeShim);
    expect(claudeCommand('win32', env(npm, native))!.file).toBe(path.join(npm, 'claude.cmd'));
    expect(claudeCommand('win32', env(native, npm))).toEqual({ file: path.join(native, 'claude.exe'), shell: false });
    expect(claudeCommand('win32', env(tempDir('empty-')))).toBeNull();
  });
});
