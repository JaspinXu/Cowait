/**
 * The film's panel footage: the real panel (src/ui/App) driven in a fake terminal through one break beside Claude,
 * the same way scripts/media/scenes.tsx records the README pictures. Each clip is a list of frames (ANSI + how long
 * it stayed up) plus `marks`, the clip times (ms) of the moments the film syncs to. Run through promo/capture.mjs.
 */
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { App } from '../src/ui/App.js';
import { localDay, newState, type State } from '../src/engine/state.js';
import { ACHIEVEMENTS, weekKey } from '../src/engine/progress.js';
import { DEFAULT_CONFIG, saveConfig, type Config } from '../src/config.js';
import { CWD, EDITS, fakeUndo, TITLES } from '../src/demo.js';
import { undo } from '../src/undo.js';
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
const LANG: Lang = process.env.COWAIT_PROMO_LANG === 'zh' ? 'zh' : 'en';
Object.assign(undo, fakeUndo); // the project in the film has no files

/** Someone who has just set it up: the panel still asks its one question. */
function newcomer(): State {
  const s = newState();
  s.onboarded = true;
  s.tips = ['review', 'game', 'learn', 'me', 'phone'];
  s.lastRecap = weekKey(Date.now());
  s.lastDaily = localDay(Date.now());
  s.coins = 24;
  for (const a of ACHIEVEMENTS) s.achievements[a.id] = Date.now() - 86_400_000; // no badge pops up in the middle of it
  s.history = [62_000, 75_000, 88_000].map((ms, i) => ({ cwd: CWD, ms, t: Date.now() - (i + 1) * 3_600_000 }));
  return s;
}

function open(home: string, cols: number, rows: number, initial: State, cfg: Partial<Config> = {}) {
  fs.rmSync(home, { recursive: true, force: true });
  fs.mkdirSync(home, { recursive: true });
  process.env.COWAIT_HOME = home;
  const all: Config = { ...DEFAULT_CONFIG, style: 'relax', lang: LANG, bell: false, ...cfg };
  saveConfig(all); // the panel reads config.json as it runs
  return renderSized(<App cfg={all} lang={LANG} initial={initial} daily={0} pollMs={50} hooked />, cols, rows);
}

function claude(home: string) {
  const emit = (ev: IEvent) => fs.appendFileSync(path.join(home, 'events.jsonl'), JSON.stringify(ev) + '\n');
  return {
    prompt: (p?: string, ago = 0) => emit({ t: Date.now() - ago, k: 'prompt', sid: SID, cwd: CWD, p }),
    stop: () => emit({ t: Date.now(), k: 'stop', sid: SID, cwd: CWD }),
    tool: (tool: string, extra: Partial<Extract<IEvent, { k: 'tool' }>> = {}) => emit({ t: Date.now(), k: 'tool', sid: SID, cwd: CWD, tool, ...extra }),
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
    at: async (ms: number) => {
      const d = t0 + ms - Date.now();
      if (d > 0) await sleep(d);
    },
    key: async (s: string, name?: string) => {
      if (name) marks[name] = Date.now() - t0;
      app.stdin.write(s);
      await sleep(20);
    },
    stop: (holdMs: number): Clip => {
      clearInterval(id);
      frames.push({ ansi: cur, ms: holdMs });
      return { frames, marks };
    },
  };
}
const plain = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, '');
async function until(ok: () => boolean, what: string, ms = 4000, now = () => '') {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error(`never on screen: ${what}\n${now()}`);
    await sleep(10);
  }
}

/** Into Friday Ship from the games' list, and on by `lines` lines. */
async function aboard(r: ReturnType<typeof recorder>, from: number, step: number, lines: number, name = '') {
  await r.at(from);
  await r.key('1', name && 'pitch');
  await r.at(from + step * 0.8);
  await r.key('\r', name && 'shift');
  for (let i = 1; i <= lines; i++) {
    await r.at(from + step * (0.8 + i * 1.3));
    await r.key(' ', name && `line${i}`);
  }
}

/** How a break starts: the panel asks once, Enter takes the break; Claude gets to work, and a game is up. */
export async function start(home: string, cols: number, rows: number): Promise<Clip> {
  const app = open(home, cols, rows, newcomer(), { style: '' });
  const c = claude(home);
  const on = (re: RegExp) => () => re.test(plain(app.lastFrame()));
  await until(on(/While Claude works, I want to|Claude 干活的时候/), 'the question');
  const r = recorder(app);
  await r.at(1600);
  await r.key('\r', 'choose');
  await until(on(/Friday Ship|周五上线/), 'the games');
  await r.at(2600);
  c.prompt(TITLES[LANG][0]);
  r.mark('prompt');
  await aboard(r, 4200, 2000, 2, 'film');
  await r.at(13_000);
  const clip = r.stop(1500);
  app.unmount();
  return clip;
}

/**
 * How it ends, a minute later: Claude is done and says so in one line; Enter shows what it changed, x takes a change
 * back, Esc is the game again, at the line it was at.
 */
export async function done(home: string, cols: number, rows: number): Promise<Clip> {
  const app = open(home, cols, rows, newcomer());
  const c = claude(home);
  const on = (re: RegExp) => () => re.test(plain(app.lastFrame()));
  await until(on(/Friday Ship|周五上线/), 'the games');
  c.prompt(TITLES[LANG][0], 58_000);
  const r = recorder(app);
  await aboard(r, 300, 1700, 3);
  await r.at(9800);
  r.mark('calm');
  for (const i of [0, 2, 5]) c.tool('Edit', { edit: EDITS[i] }); // the last one nobody asked for
  await r.at(11_400);
  c.tool('Bash', { bash: { cmd: 'npm test', test: true, result: 'pass' } });
  c.stop();
  r.mark('stop');
  await until(on(/Claude is done|Claude 改好了/), 'the one line', 4000, () => plain(app.lastFrame()));
  r.mark('done');
  await r.at(15_400);
  await r.key('\r', 'look');
  await until(on(/Esc back|Esc 回去/), 'what changed');
  await r.at(16_800);
  await r.key('\x1b[C', 'file');
  await r.at(17_400);
  await r.key('\x1b[C', 'file2');
  await r.at(18_400);
  await r.key('x', 'undo'); // it asks why, which may stay empty
  await r.at(19_400);
  await r.key('\r', 'gone');
  await until(on(/Undone|已撤掉/), 'the change taken back', 4000, () => plain(app.lastFrame()));
  await r.at(21_600);
  await r.key('\x1b', 'back');
  await until(on(/Lin|林曼/), 'the scene again');
  await r.at(23_200);
  await r.key(' ', 'next');
  await r.at(25_600);
  const clip = r.stop(1500);
  app.unmount();
  return clip;
}

/** A game opened from the Play tab's list while Claude works, then `keys` typed, each followed by its wait. */
async function game(home: string, cols: number, rows: number, since: number, keys: string[], waits: number[]): Promise<Clip> {
  const s = newcomer();
  s.sessions[SID] = { cwd: CWD, status: 'busy', turnStart: Date.now() - since, lastAt: Date.now(), tools: 4, edits: 0, pass: false, fail: false };
  const app = open(home, cols, rows, s);
  await until(() => /Friday Ship|周五上线/.test(plain(app.lastFrame())), 'the games');
  const r = recorder(app);
  await r.at(300);
  for (let i = 0; i < keys.length; i++) {
    await r.key(keys[i], `k${i}`);
    await sleep(waits[i] ?? 400);
  }
  const clip = r.stop(1500);
  app.unmount();
  return clip;
}
export const dungeon = (home: string, cols: number, rows: number) => game(home, cols, rows, 22_000, ['2', '\r', '1', '1', '1'], [700, 900, 600, 600, 600]);
/** The puzzle changes every day: today's own solution is played, whatever day this is recorded. */
export const puzzle = (home: string, cols: number, rows: number) => {
  const p = dailyPuzzle(localDay(Date.now()));
  return game(home, cols, rows, 37_000, ['3', '\r', ...(solve(p.start, p.target, p.buttons) ?? [0, 0]).map((b) => String(b + 1))], [600, 700, 450, 450, 450, 450, 450]);
};
