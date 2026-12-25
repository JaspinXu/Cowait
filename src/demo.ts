/**
 * `cowait demo`: a fake Claude session that writes the same events the real hook
 * writes, so you can try every mode without Claude Code. It also plays the hook's
 * part for review notes (picks them up and marks them delivered), and taking a change back only
 * looks like it: the fake project has no files.
 */
import { appendLine } from './fsutil.js';
import { paths } from './paths.js';
import { claimNotes } from './feedback.js';
import { loadConfig } from './config.js';
import { resolveLang, type Lang } from './i18n.js';
import type { EditInfo, IEvent, PatchHunk } from './events.js';
import { fileOf, undo } from './undo.js';

/** What the fake user asked for in each turn: the turn titles in the review tab. */
export const TITLES: Record<Lang, string[]> = {
  zh: ['给下单接口加上参数校验，支付重试别重复扣款', '补上订单接口的测试，顺便处理缓存雪崩', '数据库连接池调小一点，重试加上退避'],
  en: ['Validate the order input and make payment retries safe', 'Add tests for the orders API and fix the cache avalanche', 'Shrink the DB pool and add backoff to retries'],
};

export const CWD = process.platform === 'win32' ? 'G:\\code\\shop-api' : '/home/dev/shop-api';
const f = (p: string) => (process.platform === 'win32' ? `${CWD}\\${p.replace(/\//g, '\\')}` : `${CWD}/${p}`);

/** A change the way Claude Code reports it: from which line, with the lines around it that stayed. */
function patch(start: number, before: string, after: string): PatchHunk[] {
  const [a, b] = [before.split('\n'), after.split('\n')];
  let head = 0;
  while (head < a.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const mark = (tag: string, lines: string[]) => lines.map((l) => tag + l);
  return [
    {
      oldStart: start,
      newStart: start,
      lines: [...mark(' ', a.slice(0, head)), ...mark('-', a.slice(head, a.length - tail)), ...mark('+', b.slice(head, b.length - tail)), ...mark(' ', a.slice(a.length - tail))],
    },
  ];
}

/** The fake project's changes (also used by scripts/media to record the README pictures). */
export const EDITS: EditInfo[] = [
  {
    file: f('src/routes/orders.ts'),
    kind: 'edit',
    patch: patch(
      12,
      "router.post('/orders', async (req, res) => {\n  const order = await db.orders.create(req.body);\n  res.json(order);\n});",
      "router.post('/orders', async (req, res) => {\n  const parsed = OrderInput.safeParse(req.body);\n  if (!parsed.success) {\n    return res.status(400).json({ error: parsed.error.flatten() });\n  }\n  const order = await db.orders.create(parsed.data);\n  res.status(201).json(order);\n});",
    ),
  },
  {
    // A follow-up edit to the same file: the panel folds it into the open card.
    file: f('src/routes/orders.ts'),
    kind: 'edit',
    patch: patch(
      1,
      "import { Router } from 'express';",
      "import { Router } from 'express';\nimport { OrderInput } from '../schemas/order';",
    ),
  },
  {
    file: f('src/services/payment.ts'),
    kind: 'edit',
    patch: patch(
      18,
      'export async function charge(orderId: string, amount: number) {\n  return stripe.paymentIntents.create({ amount, currency: "sgd" });\n}',
      'export async function charge(orderId: string, amount: number) {\n  // Retries must not double-charge: reuse one key per order.\n  return stripe.paymentIntents.create(\n    { amount, currency: "sgd", metadata: { orderId } },\n    { idempotencyKey: `charge-${orderId}` },\n  );\n}',
    ),
  },
  {
    file: f('tests/orders.test.ts'),
    kind: 'write',
    created: true,
    hunks: [
      {
        old: '',
        new: "import { describe, it, expect } from 'vitest';\nimport request from 'supertest';\nimport { app } from '../src/app';\n\ndescribe('POST /orders', () => {\n  it('rejects an empty body', async () => {\n    const res = await request(app).post('/orders').send({});\n    expect(res.status).toBe(400);\n  });\n\n  it('creates an order', async () => {\n    const res = await request(app).post('/orders').send({ sku: 'A1', qty: 2 });\n    expect(res.status).toBe(201);\n  });\n});",
      },
    ],
  },
  {
    file: f('src/lib/cache.ts'),
    kind: 'edit',
    patch: patch(
      31,
      'await redis.set(key, JSON.stringify(value), "EX", ttl);',
      '// Spread expiries so hot keys do not all expire at once (cache avalanche).\nconst jitter = Math.floor(Math.random() * ttl * 0.1);\nawait redis.set(key, JSON.stringify(value), "EX", ttl + jitter);',
    ),
  },
  {
    file: f('src/db/pool.ts'),
    kind: 'edit',
    patch: patch(
      4,
      'export const pool = new Pool({\n  connectionString: process.env.DATABASE_URL,\n  max: 50,\n});',
      'export const pool = new Pool({\n  connectionString: process.env.DATABASE_URL,\n  max: 10,\n  idleTimeoutMillis: 30_000,\n  connectionTimeoutMillis: 5_000,\n});',
    ),
  },
  {
    file: f('src/utils/retry.ts'),
    kind: 'edit',
    patch: patch(
      7,
      'for (let i = 0; i < tries; i++) {\n  try { return await fn(); } catch (e) { last = e; }\n}',
      'for (let i = 0; i < tries; i++) {\n  try {\n    return await fn();\n  } catch (e) {\n    last = e;\n    await sleep(2 ** i * 100 + Math.random() * 100); // exponential backoff + jitter\n  }\n}',
    ),
  },
];

export const fakeUndo: typeof undo = {
  look: () => ({ no: null, commit: true }),
  apply: (card) => ({ ok: true, undone: { file: fileOf(card), copy: '', was: '', now: null }, before: '', after: null, committed: false }),
  putBack: () => 'ok',
  lastCopy: () => null,
};

type Step = [delayMs: number, make: (t: number) => IEvent | null];

export function startDemo(speed = 1, lang: Lang = resolveLang(loadConfig())): () => void {
  const sid = 'demo';
  let turn = 0;
  let timer: NodeJS.Timeout | undefined;
  let stopped = false;

  const write = (ev: IEvent) => appendLine(paths.events(), JSON.stringify(ev));
  const tool = (t: number, name: string, extra: Partial<Extract<IEvent, { k: 'tool' }>> = {}): IEvent => ({ t, k: 'tool', sid, cwd: CWD, tool: name, ...extra });

  // Each turn: read, a few edits, run the tests. Turn 0 edits orders.ts twice (one card, two edits).
  const TURNS = [EDITS.slice(0, 3), EDITS.slice(3, 5), EDITS.slice(5, 7)];
  const turnSteps = (n: number): Step[] => {
    const edits = TURNS[n % TURNS.length];
    const pass = n % 4 !== 2;
    return [
      [0, (t) => ({ t, k: 'prompt', sid, cwd: CWD, p: TITLES[lang][n % TITLES[lang].length] })],
      [2500, (t) => tool(t, 'Read')],
      ...edits.flatMap((e, i): Step[] => [
        [i === 0 ? 3000 : 2500, (t) => tool(t, e.kind === 'write' ? 'Write' : 'Edit', { edit: e })],
        [1500, (t) => tool(t, 'Grep')],
      ]),
      [3000, (t) => tool(t, 'Bash', { bash: { cmd: 'npm test', test: true, result: pass ? 'pass' : 'fail' } })],
      [3000, (t) => ({ t, k: 'stop', sid, cwd: CWD })],
      [9000, () => null],
    ];
  };

  // Quitting the demo can lead back to the real panel, in this same process.
  const realUndo = { ...undo };
  Object.assign(undo, fakeUndo);

  let steps: Step[] = turnSteps(0);
  let i = 0;
  const next = () => {
    if (stopped) return;
    if (i >= steps.length) {
      turn++;
      steps = turnSteps(turn);
      i = 0;
    }
    const [delay, make] = steps[i++];
    timer = setTimeout(() => {
      const t = Date.now();
      const ev = make(t);
      if (ev) {
        write(ev);
        // Play the hook's part: hand waiting review notes to "Claude".
        if (ev.k === 'tool' || ev.k === 'prompt') {
          const notes = claimNotes();
          if (notes.length) write({ t, k: 'delivered', sid, ids: notes.map((x) => x.id) });
        }
      }
      next();
    }, delay * speed);
  };
  next();
  return () => {
    stopped = true;
    Object.assign(undo, realUndo);
    if (timer) clearTimeout(timer);
  };
}
