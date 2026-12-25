/**
 * Scripted Cowait sessions for the README pictures. They drive the real panel (src/ui/App) in a
 * fake terminal, feed it the same events the hook writes, and hand back what was on screen.
 * Run through scripts/media/record.mjs (it bundles this file), not directly.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import React from 'react';
import { App } from '../../src/ui/App.js';
import { emptyDay, localDay, newState, type State } from '../../src/engine/state.js';
import { weekKey } from '../../src/engine/progress.js';
import { DEFAULT_CONFIG, type Config } from '../../src/config.js';
import { CWD, EDITS, fakeUndo, TITLES } from '../../src/demo.js';
import { undo } from '../../src/undo.js';
import { claimNotes } from '../../src/feedback.js';
import { saveDeck } from '../../src/learn/decks.js';
import { beginShift, newWeek } from '../../src/game/friday.js';
import { phone } from '../../src/phone.js';
import type { IEvent } from '../../src/events.js';
import type { Lang } from '../../src/i18n.js';
import { renderSized } from '../../test/render.js';

export interface Frame {
  ansi: string;
  ms: number;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const SID = 'demo';
Object.assign(undo, fakeUndo); // the project in the pictures has no files

const TEXT = {
  en: {
    note: 'returning 201 breaks the frontend, keep 200',
    why: 'not part of this task',
    free: 'also add a CHANGELOG entry',
    deck: 'Recent changes · 2026-11-01 09:30',
    q: 'Why does POST /orders now run OrderInput.safeParse before db.orders.create?',
    a: 'So a malformed body is rejected with a 400 and the validation errors instead of being written to the database. Success now returns 201 instead of 200, so check any client that looks at the status code.',
  },
  zh: {
    note: '这里返回 201 前端会出错，保持 200',
    why: '这次没让你改这个',
    free: '顺便在 CHANGELOG 里记一笔',
    deck: '看懂最近的改动 · 2026-11-01 09:30',
    q: '为什么 POST /orders 现在要先调用 OrderInput.safeParse，再写数据库？',
    a: '这样格式不对的请求体会直接返回 400 和校验错误，不会写进数据库。另外成功时的状态码从 200 变成了 201，判断了状态码的前端要跟着改。',
  },
};

/** Someone who has used Cowait for a while: a streak going, some levels, a decent review record. */
function seasoned(turnMs: number[]): State {
  const s = newState();
  const now = Date.now();
  s.onboarded = true;
  s.tips = ['review', 'game', 'learn', 'me'];
  s.lastRecap = weekKey(now);
  s.energy = 6;
  s.coins = 37;
  s.lastDaily = localDay(now);
  Object.assign(s.totals, { turns: 46, testsPassed: 31, cards: 120, reviewed: 92, flagged: 9, delivered: 11, learned: 140, runs: 6, wins: 1, bestFloor: 6, puzzles: 5 });
  s.history = turnMs.map((ms, i) => ({ cwd: CWD, ms, t: now - (i + 1) * 3_600_000 }));
  // Four useful days before today: today keeps the streak alive.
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

function busy(s: State, sinceMs: number): State {
  s.sessions[SID] = { cwd: CWD, status: 'busy', turnStart: Date.now() - sinceMs, lastAt: Date.now(), tools: 4, edits: 0, pass: false, fail: false };
  return s;
}

/** A fresh data folder, `prepare` run inside it, then the panel. */
function open(home: string, lang: Lang, cols: number, rows: number, initial: State, prepare = () => {}, cfg: Partial<Config> = {}) {
  fs.rmSync(home, { recursive: true, force: true });
  fs.mkdirSync(home, { recursive: true });
  process.env.COWAIT_HOME = home;
  prepare();
  return { home, app: renderSized(<App cfg={{ ...DEFAULT_CONFIG, lang, bell: false, ...cfg }} lang={lang} initial={initial} daily={0} pollMs={50} />, cols, rows) };
}

function claude(home: string) {
  const emit = (ev: IEvent) => fs.appendFileSync(path.join(home, 'events.jsonl'), JSON.stringify(ev) + '\n');
  return {
    prompt: (p?: string) => emit({ t: Date.now(), k: 'prompt', sid: SID, cwd: CWD, p }),
    stop: () => emit({ t: Date.now(), k: 'stop', sid: SID, cwd: CWD }),
    tool: (tool: string, extra: Partial<Extract<IEvent, { k: 'tool' }>> = {}) => emit({ t: Date.now(), k: 'tool', sid: SID, cwd: CWD, tool, ...extra }),
    /** What the hook does on Claude's next step: hand over waiting notes. */
    relay: () => {
      const notes = claimNotes();
      if (notes.length) emit({ t: Date.now(), k: 'delivered', sid: SID, ids: notes.map((n) => n.id) });
    },
  };
}

function keyboard(app: { stdin: { write: (s: string) => void } }) {
  return {
    // One key at a time: a fake terminal can merge keys written back to back.
    keys: async (s: string, wait = 0) => {
      for (const ch of s) {
        app.stdin.write(ch);
        await sleep(20);
      }
      await sleep(wait);
    },
    type: async (s: string, per = 60) => {
      for (const ch of s) {
        app.stdin.write(ch);
        await sleep(per);
      }
    },
  };
}

/** Which quests a day brings depends on the date: let a reward that covers the keys at the bottom pass. */
async function keysShown(app: { lastFrame: () => string }) {
  for (let i = 0; i < 100 && !/\? (help|帮助)/.test(app.lastFrame()); i++) await sleep(100);
}

/** Samples the screen, merging consecutive identical frames into one with a duration. */
function recorder(app: { lastFrame: () => string }) {
  const frames: Frame[] = [];
  let cur = app.lastFrame();
  let since = Date.now();
  const id = setInterval(() => {
    const f = app.lastFrame();
    if (f === cur) return;
    const now = Date.now();
    if (cur) frames.push({ ansi: cur, ms: now - since });
    cur = f;
    since = now;
  }, 30);
  return (holdLastMs: number) => {
    clearInterval(id);
    frames.push({ ansi: cur, ms: holdLastMs });
    return frames;
  };
}

/**
 * The README GIF: a turn's files as they come in (two edits to one file folded together), a note
 * Claude receives on its next step, a change nobody asked for taken back, the "finished" alert, approving
 * the turn, a Friday Ship shift, the Me tab.
 */
export async function demoGif(home: string, lang: Lang, cols = 80, rows = 28): Promise<Frame[]> {
  const T = TEXT[lang];
  const { app } = open(home, lang, cols, rows, seasoned([62_000, 75_000, 88_000]));
  const c = claude(home);
  const { keys, type } = keyboard(app);
  const stop = recorder(app);
  await sleep(900);
  c.prompt(TITLES[lang][0]);
  await sleep(1100);
  c.tool('Read');
  await sleep(900);
  c.tool('Edit', { edit: EDITS[0] }); // orders.ts
  await sleep(1500);
  c.tool('Edit', { edit: EDITS[1] }); // orders.ts again: folded into the same entry
  await sleep(1300);
  c.tool('Edit', { edit: EDITS[2] }); // payment.ts
  await sleep(1700);
  await keys('n', 350);
  await type(T.note);
  await sleep(500);
  await keys('\r', 1300);
  c.tool('Bash', { bash: { cmd: 'npm test', test: true, result: 'pass' } });
  c.relay(); // "Claude got your note"
  await sleep(2200);
  await keys('y', 900); // payment.ts, read and fine
  c.tool('Edit', { edit: EDITS[5] }); // pool.ts: nobody asked for that
  await sleep(2100);
  await keys('x', 700);
  await type(T.why);
  await sleep(500);
  await keys('\r', 1800); // gone from the file
  c.tool('Write', { edit: EDITS[3] });
  c.relay();
  await sleep(1600);
  c.stop();
  await sleep(2600); // the "finished" alert
  await keys('\r', 2200); // Enter: straight to what is left of that turn
  await keys('Y', 2600); // approve the rest of the turn
  await sleep(1200); // queue empty: auto mode moves on to the game list
  await keys('1', 1500); // Friday Ship: Pip's pitch
  await keys('\r', 1700); // today's shift is free: Monday morning, Lin types out her first line
  await keys(' ', 900); // Jay: a long line, skipped ahead halfway
  await keys(' ', 1100);
  await keys(' ', 1300); // Lin
  await keys(' ', 1800); // Pip
  await keys(' ', 1500); // Lin, then the choices
  await keys('1', 2600); // read the codebase first: Zhou approves
  await keys('\x1b', 600);
  await keys('\t', 600);
  await keys('\t', 900); // Phone: which phone you have
  await keys('\t', 2800); // Me: level, streak, today's quests
  const frames = stop(2400);
  app.unmount();
  return frames;
}

/** Review: a card holding two edits to one file, with a note to Claude being typed. */
export async function reviewShot(home: string, lang: Lang, cols = 76, rows = 24): Promise<string> {
  const { app } = open(home, lang, cols, rows, seasoned([62_000, 75_000, 88_000]));
  const c = claude(home);
  const { keys, type } = keyboard(app);
  c.prompt(TITLES[lang][0]);
  c.tool('Read');
  c.tool('Edit', { edit: EDITS[0] });
  c.tool('Edit', { edit: EDITS[1] });
  c.tool('Edit', { edit: EDITS[2] });
  await sleep(400);
  await keys('n', 100);
  await type(TEXT[lang].note, 10);
  await sleep(300);
  const f = app.lastFrame();
  app.unmount();
  return f;
}

/**
 * Play: Friday Ship on a Wednesday morning, Pip owning up to an API it made up, the choices on
 * screen with Insight on (four files really read today), so each shows which way it moves the meters.
 */
export async function fridayShot(home: string, lang: Lang, cols = 76, rows = 24): Promise<string> {
  const s = busy(seasoned([62_000, 75_000, 88_000]), 41_000);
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
  const { app } = open(home, lang, cols, rows, s, undefined, { motion: false });
  const { keys } = keyboard(app);
  await sleep(300);
  // Through the lines until the choices are up.
  const ready = /1-2 (choose|选择)/;
  for (let i = 0; i < 6 && !ready.test(app.lastFrame()); i++) await keys(' ', 150);
  await sleep(200);
  await keysShown(app);
  const f = app.lastFrame();
  app.unmount();
  return f;
}

/** Me: level, streak, today's quests, achievements. */
export async function meShot(home: string, lang: Lang, cols = 76, rows = 24): Promise<string> {
  const s = seasoned([62_000, 75_000, 88_000]);
  const today = localDay(Date.now());
  s.days[today] = { ...emptyDay(), turns: 3, files: 7, reviewed: 6, learned: 4, xp: 72 };
  s.quests = { day: today, done: [] };
  const { app } = open(home, lang, cols, rows, s);
  const { keys } = keyboard(app);
  await sleep(300);
  // Auto mode picks the starting tab; step through until the Me tab is on screen.
  for (let i = 0; i < 6 && !/github\.com\/JaspinXu\/Cowait/.test(app.lastFrame()); i++) await keys('\t', 300);
  await sleep(300);
  await keysShown(app);
  const f = app.lastFrame();
  app.unmount();
  return f;
}

/** Phone: an iPhone, everything Cowait can check already in place, one click from opening. */
export async function phoneShot(home: string, lang: Lang, cols = 76, rows = 24): Promise<string> {
  const real = phone.detect;
  phone.detect = async () => ({ platform: process.platform, apple: true, pane: path.join(os.homedir(), 'Downloads', 'Pane.exe'), mirroring: true });
  const { app } = open(home, lang, cols, rows, seasoned([62_000, 75_000, 88_000]), undefined, { phone: 'iphone', autoMode: false });
  const { keys } = keyboard(app);
  await sleep(300);
  for (let i = 0; i < 6 && !/iPhone · /.test(app.lastFrame()); i++) await keys('\t', 300);
  await sleep(400);
  const f = app.lastFrame();
  app.unmount();
  phone.detect = real;
  return f;
}

/** Learn: a card the AI wrote about Claude's latest change, flipped. */
export async function learnShot(home: string, lang: Lang, cols = 76, rows = 24): Promise<string> {
  const T = TEXT[lang];
  // Short recent turns: auto mode opens the Learn tab.
  const s = busy(seasoned([20_000, 26_000, 31_000]), 9_000);
  s.learnDeck = 'changes-demo';
  const { app } = open(home, lang, cols, rows, s, () =>
    saveDeck({ id: 'changes-demo', title: T.deck, generated: true, createdAt: Date.now(), cards: [{ id: 'changes-demo.1', q: T.q, a: T.a }] }),
  );
  const { keys } = keyboard(app);
  await sleep(300);
  await keys(' ', 300);
  const f = app.lastFrame();
  app.unmount();
  return f;
}
