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
    const cfg = { ...DEFAULT_CONFIG, bell: false, lang: 'en' as const, llm: 'anthropic' as const, autoMode: false };
    const app = render(<App cfg={cfg} lang="en" initial={st} daily={0} pollMs={30} />);
    try {
      await sleep(80);
      await press(app, '\t', 'Friday Ship'); // Review → Play
      await press(app, '\t', 'Q:'); // → Learn
      await press(app, 'g', 'Writing cards');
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
