import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import React from 'react';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { render } from 'ink-testing-library';
import { App } from '../src/ui/App.js';
import { newState, type State } from '../src/engine/state.js';
import { applyEvents } from '../src/engine/reducer.js';
import { DEFAULT_CONFIG } from '../src/config.js';
import { tempHome } from './helpers.js';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (check: () => boolean, ms = 3000) => {
  const end = Date.now() + ms;
  while (!check() && Date.now() < end) await sleep(15);
};
type Term = { stdin: { write: (s: string) => void }; lastFrame: () => string | undefined };
/** Press a key that changes the screen and wait for it (see ui.test.tsx). */
const press = async (app: Term, key: string, shows: string) => {
  const before = app.lastFrame();
  app.stdin.write(key);
  await until(() => (app.lastFrame() ?? '').includes(shows), 1500);
  if (!(app.lastFrame() ?? '').includes(shows) && app.lastFrame() === before) {
    app.stdin.write(key);
    await until(() => (app.lastFrame() ?? '').includes(shows));
  }
  expect(app.lastFrame()).toContain(shows);
  await sleep(50);
};
const SHIFT_TAB = '\x1b[Z';

/** A Messages API that takes `ms` to answer, then fails. */
async function slowFailingApi(ms: number) {
  let calls = 0;
  const server = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      calls++;
      setTimeout(() => {
        res.writeHead(500, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ type: 'error', error: { type: 'api_error', message: 'overloaded right now' } }));
      }, ms);
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}`, calls: () => calls, close: () => new Promise<void>((r) => server.close(() => r())) };
}

const saved = { url: process.env.ANTHROPIC_BASE_URL, key: process.env.ANTHROPIC_API_KEY };
beforeEach(() => {
  tempHome();
});
afterEach(() => {
  for (const [k, v] of [['ANTHROPIC_BASE_URL', saved.url], ['ANTHROPIC_API_KEY', saved.key]] as const) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

describe('an AI deck being written', () => {
  it('is not forgotten when you switch tabs: the result shows on return, and a second one is refused meanwhile', async () => {
    const srv = await slowFailingApi(1500);
    process.env.ANTHROPIC_BASE_URL = srv.url;
    process.env.ANTHROPIC_API_KEY = 'test-not-a-key';
    const st: State = { ...newState(), onboarded: true, tips: ['review', 'game', 'learn', 'phone', 'me'] };
    applyEvents(st, [{ t: Date.now(), k: 'tool', sid: 's', cwd: '/proj', tool: 'Edit', edit: { file: '/proj/a.ts', kind: 'edit', hunks: [{ old: 'a', new: 'b' }] } }]);
    const cfg = { ...DEFAULT_CONFIG, style: 'review' as const, bell: false, lang: 'en' as const, llm: 'anthropic' as const, autoMode: false };
    const app = render(<App cfg={cfg} lang="en" initial={st} daily={0} pollMs={30} />);
    try {
      await sleep(80);
      await press(app, '\t', 'Friday Ship'); // Review → Play
      await press(app, '\t', 'Q:'); // → Learn
      await press(app, 'g', 'Writing cards');
      // Which way it is written: an API key is billed.
      await until(() => (app.lastFrame() ?? '').includes('(API · claude-haiku-5-5)'));
      expect(app.lastFrame()).toContain('(API · claude-haiku-5-5)');
      // Away and back while it is still being written.
      await press(app, '\t', 'Which phone');
      await press(app, SHIFT_TAB, 'Q:');
      expect(app.lastFrame()).toContain('Writing cards');
      await press(app, 'g', 'Already writing');
      // The failure is shown even though the tab it started on was closed in between.
      await until(() => (app.lastFrame() ?? '').includes('Could not generate'), 5000);
      expect(app.lastFrame()).toContain('Could not generate');
      expect(srv.calls()).toBe(1);
    } finally {
      app.unmount();
      await srv.close();
    }
  }, 15_000);
});

/** A Messages API that answers with two cards, the way Haiku writes them (code in backticks). */
async function cardsApi() {
  let calls = 0;
  const text = JSON.stringify([
    { q: 'What was `total` renamed to?', a: '`cartTotal`, in src/cart.js.' },
    { q: 'Why update the test too?', a: 'It imported the old name.' },
  ]);
  const server = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      calls++;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ type: 'message', role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'text', text }] }));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}`, calls: () => calls, close: () => new Promise<void>((r) => server.close(() => r())) };
}

describe('a deck about Claude’s changes', () => {
  it('is written once per set of changes: g again switches to it instead of asking the same questions', async () => {
    const srv = await cardsApi();
    process.env.ANTHROPIC_BASE_URL = srv.url;
    process.env.ANTHROPIC_API_KEY = 'test-not-a-key';
    const st: State = { ...newState(), onboarded: true, tips: ['review', 'game', 'learn', 'phone', 'me'] };
    applyEvents(st, [{ t: Date.now(), k: 'tool', sid: 's', cwd: '/proj', tool: 'Edit', edit: { file: '/proj/src/cart.js', kind: 'edit', hunks: [{ old: 'total', new: 'cartTotal' }] } }]);
    const cfg = { ...DEFAULT_CONFIG, style: 'review' as const, bell: false, lang: 'en' as const, llm: 'anthropic' as const, autoMode: false };
    const app = render(<App cfg={cfg} lang="en" initial={st} daily={0} pollMs={30} />);
    try {
      await sleep(80);
      await press(app, '\t', 'Friday Ship');
      await press(app, '\t', 'Q:');
      app.stdin.write('g');
      await until(() => (app.lastFrame() ?? '').includes('New deck'), 5000);
      expect(app.lastFrame()).toContain('Recent changes');
      await press(app, 'g', 'already have a deck');
      expect(srv.calls()).toBe(1);
    } finally {
      app.unmount();
      await srv.close();
    }
  }, 15_000);
});

describe('code in a flashcard', () => {
  it('is drawn in a colour instead of between backticks, when the backticks pair up and there are colours', async () => {
    const { codeSpans } = await import('../src/ui/common.js');
    const spans = codeSpans('rename `total` to `cartTotal`', 'yellow', {}) as any[];
    expect(Array.isArray(spans)).toBe(true);
    expect(spans.filter((p) => typeof p !== 'string').map((p) => p.props.children)).toEqual(['total', 'cartTotal']);
    expect(spans.filter((p) => typeof p === 'string').join('')).not.toContain('`');
    // Unpaired, or no colours: left as written (the backticks are the only marking left).
    expect(codeSpans('a ` b', 'yellow', {})).toBe('a ` b');
    expect(codeSpans('rename `total`', 'yellow', { NO_COLOR: '1' })).toBe('rename `total`');
  });
});
