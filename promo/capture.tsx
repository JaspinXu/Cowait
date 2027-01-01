/**
 * The promo film's panel footage: the real panel (src/ui/App) driven through scripted Claude turns
 * in a fake terminal, the same way scripts/media/scenes.tsx records the README pictures. Each clip
 * is a list of frames (ANSI + how long it stayed up) plus `marks`, the clip times (ms) of the
 * moments the film syncs to. Run through promo/capture.mjs, which bundles this file.
 */
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { App } from '../src/ui/App.js';
import { emptyDay, localDay, newState, type State } from '../src/engine/state.js';
import { weekKey } from '../src/engine/progress.js';
import { DEFAULT_CONFIG, saveConfig, type Config } from '../src/config.js';
import { CWD, EDITS, TITLES } from '../src/demo.js';
import { claimNotes } from '../src/feedback.js';
import { saveDeck } from '../src/learn/decks.js';
import { beginShift, newWeek } from '../src/game/friday.js';
import { dailyPuzzle, solve } from '../src/game/stack.js';
import type { IEvent } from '../src/events.js';
import type { Lang } from '../src/i18n.js';
import { renderSized } from '../test/render.js';

export interface Frame {
  ansi: string;
  ms: number;
}
export interface Clip {
  frames: Frame[];
  marks: Record<string, number>;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const SID = 'demo';
/** The panel's language: capture.mjs sets it from its --lang (the film has a cut per language). */
const LANG: Lang = process.env.COWAIT_PROMO_LANG === 'zh' ? 'zh' : 'en';
const NOTE = { en: 'returning 201 breaks the frontend, keep 200', zh: '返回 201 前端会报错，保持 200' }[LANG];

/** Someone a few days in: a streak going, a few levels, some energy. */
function seasoned(): State {
  const s = newState();
  const now = Date.now();
  s.onboarded = true;
  s.tips = ['review', 'game', 'learn', 'me', 'phone'];
  s.lastRecap = weekKey(now);
  s.energy = 6;
  s.coins = 37;
  s.lastDaily = localDay(now);
  Object.assign(s.totals, { turns: 46, testsPassed: 31, cards: 120, reviewed: 92, flagged: 9, delivered: 11, learned: 140, runs: 6, wins: 1, bestFloor: 6, puzzles: 5 });
  s.history = [62_000, 75_000, 88_000].map((ms, i) => ({ cwd: CWD, ms, t: now - (i + 1) * 3_600_000 }));
  for (let i = 1; i <= 4; i++) {
    const day = localDay(now - i * 86_400_000);
    s.days[day] = { ...emptyDay(), turns: 6, files: 14, reviewed: 11, flagged: 1, learned: 8, puzzle: i % 2 ? 3 : 2, xp: 190 };
  }
  s.xp = 2080;
  s.level = 9;
  s.bestStreak = 9;
  s.best.wpm = 68;
  for (const id of ['first_review', 'review_50', 'full_turn', 'coverage_80', 'first_note', 'streak_3', 'learn_100', 'dungeon_win', 'puzzle_perfect', 'wpm_60']) s.achievements[id] = now - 86_400_000;
  return s;
}

function open(home: string, cols: number, rows: number, initial: State, prepare = () => {}, cfg: Partial<Config> = {}) {
  fs.rmSync(home, { recursive: true, force: true });
  fs.mkdirSync(home, { recursive: true });
  process.env.COWAIT_HOME = home;
  prepare();
  // The panel reads config.json as it runs: write the shot's settings there too.
  saveConfig({ ...DEFAULT_CONFIG, style: 'review', lang: LANG, bell: false, ...cfg }); // the film shows following the changes
  return renderSized(<App cfg={{ ...DEFAULT_CONFIG, style: 'review' as const, lang: LANG, bell: false, ...cfg }} lang={LANG} initial={initial} daily={0} pollMs={50} />, cols, rows);
}

function claude(home: string) {
  const emit = (ev: IEvent) => fs.appendFileSync(path.join(home, 'events.jsonl'), JSON.stringify(ev) + '\n');
  return {
    prompt: (p?: string) => emit({ t: Date.now(), k: 'prompt', sid: SID, cwd: CWD, p }),
    stop: () => emit({ t: Date.now(), k: 'stop', sid: SID, cwd: CWD }),
    tool: (tool: string, extra: Partial<Extract<IEvent, { k: 'tool' }>> = {}) => emit({ t: Date.now(), k: 'tool', sid: SID, cwd: CWD, tool, ...extra }),
    relay: () => {
      const notes = claimNotes();
      if (notes.length) emit({ t: Date.now(), k: 'delivered', sid: SID, ids: notes.map((n) => n.id) });
    },
  };
}

/** Samples the screen every 15 ms, merging identical frames; `mark(name)` notes the clip time. */
function recorder(app: { lastFrame: () => string; stdin: { write: (s: string) => void } }) {
  const frames: Frame[] = [];
  const marks: Record<string, number> = {};
  const t0 = Date.now();
  let cur = app.lastFrame();
  let since = t0;
  const id = setInterval(() => {
    const f = app.lastFrame();
    if (f === cur) return;
    const now = Date.now();
    frames.push({ ansi: cur, ms: now - since });
    cur = f;
    since = now;
  }, 15);
  return {
    mark: (name: string) => (marks[name] = Date.now() - t0),
    /** Wait until clip time `ms`. */
    at: async (ms: number) => {
      const d = t0 + ms - Date.now();
      if (d > 0) await sleep(d);
    },
    key: async (s: string) => {
      for (const ch of s) {
        app.stdin.write(ch);
        await sleep(20);
      }
    },
    type: async (s: string, per: number) => {
      for (const ch of s) {
        app.stdin.write(ch);
        await sleep(per);
      }
    },
    stop: (holdMs: number): Clip => {
      clearInterval(id);
      frames.push({ ansi: cur, ms: holdMs });
      return { frames, marks };
    },
  };
}

/**
 * The turn: the panel waiting, the prompt arriving, three edits coming in (two to one file folded
 * together), a note typed on orders.ts and relayed on Claude's next step, then Y approving the rest.
 * Times are clip ms; the film starts the clip when the panel slides in.
 */
export async function turn(home: string, cols: number, rows: number): Promise<Clip> {
  const s = seasoned();
  const app = open(home, cols, rows, s);
  const c = claude(home);
  const r = recorder(app);
  await r.at(1500);
  c.prompt(TITLES[LANG][0]);
  r.mark('prompt');
  await r.at(3000);
  c.tool('Read');
  await r.at(6300);
  c.tool('Edit', { edit: EDITS[0] });
  r.mark('edit1');
  await r.at(7400);
  c.tool('Edit', { edit: EDITS[1] });
  r.mark('edit2');
  await r.at(8800);
  c.tool('Edit', { edit: EDITS[2] });
  r.mark('edit3');
  await r.at(14800);
  await r.key('n');
  r.mark('n');
  await r.at(15200);
  r.mark('typeFrom');
  await r.type(NOTE, 60);
  r.mark('typeTo');
  await r.at(18400);
  await r.key('\r');
  r.mark('enter');
  await r.at(19500);
  c.tool('Bash', { bash: { cmd: 'npm test', test: true, result: 'pass' } });
  c.relay();
  r.mark('relay');
  await r.at(22400);
  await r.key('Y');
  r.mark('approve');
  await r.at(25000);
  const clip = r.stop(1500);
  app.unmount();
  return clip;
}

/** Approving a change two ways: at a glance (y at once) and after reading it. */
export async function glance(home: string, cols: number, rows: number, wait: number): Promise<Clip> {
  const s = seasoned();
  const app = open(home, cols, rows, s);
  const c = claude(home);
  const r = recorder(app);
  c.prompt(TITLES[LANG][1]);
  c.tool('Edit', { edit: EDITS[4] });
  c.tool('Write', { edit: EDITS[3] });
  await r.at(600);
  r.mark('shown');
  await r.at(600 + wait);
  await r.key('y');
  r.mark('y');
  await r.at(600 + wait + 1800);
  const clip = r.stop(800);
  app.unmount();
  return clip;
}

/** Friday Ship: the game list, Pip's pitch, Monday's first lines typing out. */
export async function friday(home: string, cols: number, rows: number): Promise<Clip> {
  const s = seasoned();
  s.days[localDay(Date.now())] = { ...emptyDay(), turns: 2, files: 5, reviewed: 4, xp: 40 };
  s.sessions[SID] = { cwd: CWD, status: 'busy', turnStart: Date.now() - 9_000, lastAt: Date.now(), tools: 4, edits: 0, pass: false, fail: false };
  const app = open(home, cols, rows, s, undefined, { autoMode: false });
  const r = recorder(app);
  await r.at(800);
  await playTab(app, r);
  r.mark('list');
  await sleep(700);
  await r.key('1');
  r.mark('pitch');
  await sleep(1400);
  await r.key('\r');
  r.mark('shift');
  for (let i = 0; i < 4; i++) {
    await sleep(i ? 1500 : 2200);
    await r.key(' ');
  }
  await sleep(1300);
  const clip = r.stop(800);
  app.unmount();
  return clip;
}

/** Friday Ship mid-week with the choices up and Insight on (as in the README picture). */
export async function fridayChoice(home: string, cols: number, rows: number): Promise<string> {
  const s = seasoned();
  s.sessions[SID] = { cwd: CWD, status: 'busy', turnStart: Date.now() - 41_000, lastAt: Date.now(), tools: 4, edits: 0, pass: false, fail: false };
  s.days[localDay(Date.now())] = { ...emptyDay(), turns: 2, files: 5, reviewed: 4, xp: 40 };
  const run = newWeek(7);
  run.day = 3;
  run.flags = ['reviewer', 'alerts'];
  run.used = ['welcome', 'automerge', 'alerts', 'lunch', 'tests100', 'bigpr', 'flaky', 'coffee', 'pager'];
  beginShift(run);
  Object.assign(run, { card: 'hallucinate', pos: 2, shown: {}, meters: { q: 7, p: 4, m: 6, t: 5 } });
  s.friday = run;
  s.fridayFree = localDay(Date.now());
  s.arcade = 'friday';
  const app = open(home, cols, rows, s, undefined, { motion: false });
  const r = recorder(app);
  await r.at(300);
  for (let i = 0; i < 6 && !/1-2 (choose|选择)/.test(app.lastFrame()); i++) {
    await r.key(' ');
    await sleep(150);
  }
  await sleep(200);
  const f = app.lastFrame();
  r.stop(0);
  app.unmount();
  return f;
}

/** Press Tab until the Play tab's game list is up (the panel may pick a tab of its own as it starts). */
async function playTab(app: { lastFrame: () => string }, r: { key: (s: string) => Promise<void> }) {
  for (let i = 0; i < 6 && !/Friday Ship|周五上线/.test(app.lastFrame()); i++) {
    await r.key('\t');
    await sleep(350);
  }
}

/** A game opened from the Play tab's list, then `keys` typed, each followed by its wait. */
async function game(home: string, cols: number, rows: number, keys: string[], waits: number[]): Promise<string> {
  const s = seasoned();
  s.sessions[SID] = { cwd: CWD, status: 'busy', turnStart: Date.now() - 20_000, lastAt: Date.now(), tools: 4, edits: 0, pass: false, fail: false };
  const app = open(home, cols, rows, s, undefined, { autoMode: false });
  const r = recorder(app);
  await r.at(800);
  await playTab(app, r);
  for (let i = 0; i < keys.length; i++) {
    // `@line:N`: type the first N characters of the line the game shows (Code Sprint picks its snippet at random).
    const m = /^@line:(\d+)$/.exec(keys[i]);
    const plain = app.lastFrame().replace(/\x1b\[[0-9;]*m/g, '');
    const line = m ? (/(?:snippets|内置代码片段)\n\s*\n?\s*(\S.*)/.exec(plain)?.[1] ?? '').slice(0, Number(m[1])) : keys[i];
    await r.type(line, 70);
    await sleep(waits[i] ?? 300);
  }
  const f = app.lastFrame();
  r.stop(0);
  app.unmount();
  return f;
}

/** The puzzle changes every day: press the first two buttons of today's own solution, whatever day this is recorded. */
export const puzzle = (home: string, cols: number, rows: number) => {
  const p = dailyPuzzle(localDay(Date.now()));
  const [a, b] = solve(p.start, p.target, p.buttons) ?? [0, 0];
  return game(home, cols, rows, ['3', '\r', String(a! + 1), String(b! + 1)], [600, 600, 500, 500]);
};
export const sprint = (home: string, cols: number, rows: number) => game(home, cols, rows, ['4', '\r', '@line:16'], [600, 900, 400]);

/** Learn: a card the AI wrote about Claude's latest change, flipped. */
export async function learn(home: string, cols: number, rows: number): Promise<string> {
  const s = seasoned();
  s.history = [20_000, 26_000, 31_000].map((ms, i) => ({ cwd: CWD, ms, t: Date.now() - (i + 1) * 3_600_000 }));
  s.sessions[SID] = { cwd: CWD, status: 'busy', turnStart: Date.now() - 9_000, lastAt: Date.now(), tools: 4, edits: 0, pass: false, fail: false };
  s.learnDeck = 'changes-demo';
  const app = open(home, cols, rows, s, () =>
    saveDeck({
      id: 'changes-demo',
      title: { en: 'Recent changes · 2026-12-10 09:30', zh: '最近的改动 · 2026-12-10 09:30' }[LANG],
      generated: true,
      createdAt: Date.now(),
      cards: [
        {
          id: 'changes-demo.1',
          q: {
            en: 'Why does POST /orders now run OrderInput.safeParse before db.orders.create?',
            zh: '为什么 POST /orders 现在要先跑 OrderInput.safeParse，再调用 db.orders.create？',
          }[LANG],
          a: {
            en: 'So a malformed body is rejected with a 400 and the validation errors instead of being written to the database.',
            zh: '这样格式不对的请求会直接返回 400 和校验错误，而不是写进数据库。',
          }[LANG],
        },
      ],
    }),
  );
  const r = recorder(app);
  await r.at(300);
  await r.key(' ');
  await sleep(300);
  const f = app.lastFrame();
  r.stop(0);
  app.unmount();
  return f;
}

/** Me: level, streak, today's quests. */
export async function me(home: string, cols: number, rows: number): Promise<string> {
  const s = seasoned();
  const today = localDay(Date.now());
  s.days[today] = { ...emptyDay(), turns: 3, files: 7, reviewed: 6, learned: 4, xp: 72 };
  s.quests = { day: today, done: [] };
  const app = open(home, cols, rows, s);
  const r = recorder(app);
  await r.at(300);
  for (let i = 0; i < 6 && !/github\.com\/JaspinXu\/Cowait/.test(app.lastFrame()); i++) {
    await r.key('\t');
    await sleep(300);
  }
  await sleep(300);
  const f = app.lastFrame();
  r.stop(0);
  app.unmount();
  return f;
}
