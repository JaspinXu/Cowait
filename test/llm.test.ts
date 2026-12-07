/**
 * Where AI flashcards come from: the Messages API (against a local stand-in server) and the
 * `claude` CLI (a stand-in program put first on PATH). Nothing here talks to Anthropic.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { DEFAULT_CONFIG, type Config } from '../src/config.js';
import { aiErrorText, complete } from '../src/learn/llm.js';
import { generateTopicDeck } from '../src/learn/generate.js';
import { tempHome } from './helpers.js';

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
});
