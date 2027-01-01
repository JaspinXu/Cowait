import { describe, it, expect, beforeEach } from 'vitest';
import React from 'react';
import fs from 'node:fs';
import path from 'node:path';
import { render } from 'ink-testing-library';
import { applyEvents, sweep } from '../src/engine/reducer.js';
import { dayOf, MAX_TURNS, newState, pendingCards, turnByKey, type State } from '../src/engine/state.js';
import { applyVerdict, ECON } from '../src/engine/economy.js';
import { App } from '../src/ui/App.js';
import { DEFAULT_CONFIG } from '../src/config.js';
import { pendingNotes } from '../src/feedback.js';
import { loadState } from '../src/engine/store.js';
import type { IEvent } from '../src/events.js';
import { tempHome } from './helpers.js';

const MIN = 60_000;
const prompt = (t: number, p?: string, sid = 's'): IEvent => ({ t, k: 'prompt', sid, cwd: '/p', p });
const edit = (t: number, file: string, sid = 's'): IEvent => ({ t, k: 'tool', sid, cwd: '/p', tool: 'Edit', edit: { file, kind: 'edit', hunks: [{ old: `a${t}`, new: `b${t}` }] } });
const bash = (t: number, sid = 's'): IEvent => ({ t, k: 'tool', sid, cwd: '/p', tool: 'Bash', bash: { cmd: 'ls', test: false, result: 'unknown' } });
const stop = (t: number, sid = 's'): IEvent => ({ t, k: 'stop', sid, cwd: '/p' });
const ask = (t: number, sid = 's'): IEvent => ({ t, k: 'notify', sid, cwd: '/p', msg: 'Claude needs your permission to use Bash' });
const fullTurns = (s: State) => Object.values(s.days).reduce((n, d) => n + d.fullTurns, 0);
/** Read a card properly (not a skim). */
const read = (s: State, file: string, now = Date.now()) => applyVerdict(s, s.review.find((c) => c.file === file && c.status === 'new')!.id, 'ok', { now });
/** The panel sweeps every 30 s; run it over a stretch of time. */
const sweepOver = (s: State, from: number, to: number) => {
  for (let t = from; t <= to; t += 30_000) sweep(s, t);
};

describe('a turn interrupted or kept waiting', () => {
  it('a long wait on a permission prompt keeps the turn whole and titled', () => {
    const s = newState();
    applyEvents(s, [prompt(0, 'refactor the parser'), edit(1 * MIN, '/p/a.ts'), ask(2 * MIN)]);
    sweepOver(s, 2 * MIN, 22 * MIN); // twenty minutes at lunch
    const sigs = applyEvents(s, [bash(22 * MIN + 1000), edit(23 * MIN, '/p/b.ts'), stop(25 * MIN)]);
    expect(s.turns.map((m) => [m.title, m.files, m.end])).toEqual([['refactor the parser', 2, 25 * MIN]]);
    expect(sigs.find((x) => x.type === 'turn_done')).toMatchObject({ turn: 's@0', ms: 25 * MIN });
  });

  it('a Stop right after a long wait still ends the turn (finished alert, coins)', () => {
    const s = newState();
    applyEvents(s, [prompt(0, 'refactor the parser'), edit(1 * MIN, '/p/a.ts'), ask(2 * MIN)]);
    sweepOver(s, 2 * MIN, 22 * MIN);
    const sigs = applyEvents(s, [stop(23 * MIN)]);
    expect(sigs.map((x) => x.type)).toEqual(['turn_done']);
    expect(s.totals.turns).toBe(1);
    expect(s.coins).toBe(ECON.coinWorkTurn);
    expect(s.turns[0].end).toBe(23 * MIN);
  });

  it('a Stop for a turn an older version already timed out ends that open turn', () => {
    const s = newState();
    applyEvents(s, [prompt(0, 'refactor the parser'), edit(1 * MIN, '/p/a.ts')]);
    Object.assign(s.sessions.s, { status: 'idle', turnStart: undefined }); // what 1.1's sweep left behind
    const sigs = applyEvents(s, [stop(30 * MIN)]);
    expect(sigs.find((x) => x.type === 'turn_done')).toMatchObject({ turn: 's@0', ms: 30 * MIN });
    expect(s.turns[0].end).toBe(30 * MIN);
  });

  it('closes a turn interrupted with Esc when the next prompt arrives', () => {
    const s = newState();
    applyEvents(s, [prompt(0, 'Refactor the parser'), edit(1000, '/p/parser.ts'), prompt(60_000, 'why?'), stop(70_000)]);
    expect(turnByKey(s, 's@0')?.end).toBe(1000); // its last event
    expect(turnByKey(s, 's@60000')?.end).toBe(70_000);
  });

  it('closes a turn whose session went quiet without a Stop', () => {
    const s = newState();
    applyEvents(s, [prompt(0, 'Refactor the parser'), edit(1000, '/p/parser.ts')]);
    sweep(s, 1000 + 16 * MIN);
    expect(s.sessions.s.status).toBe('idle');
    expect(turnByKey(s, 's@0')?.end).toBe(1000);
  });
});

describe('the empty review tab after an interrupted turn', () => {
  beforeEach(() => {
    tempHome();
  });
  const cfgEn = { ...DEFAULT_CONFIG, style: 'review' as const, bell: false, lang: 'en' as const };
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  /** Nothing waits, so auto mode opened a game: go back to the review tab. */
  const reviewTab = async (app: { stdin: { write: (s: string) => void }; lastFrame: () => string | undefined }) => {
    await sleep(80);
    for (let i = 0; i < 3 && !(app.lastFrame() ?? '').includes('All caught up'); i++) {
      app.stdin.write('[Z'); // Shift+Tab
      await sleep(120);
    }
  };

  it('does not say the turn is still going', async () => {
    const t = Date.now() - 3 * 60 * MIN;
    const s: State = { ...newState(), onboarded: true, tips: ['review', 'game', 'learn', 'me'] };
    applyEvents(s, [prompt(t, 'Refactor the parser'), edit(t + 1000, '/p/parser.ts'), prompt(t + 60_000, 'why?'), stop(t + 70_000)]);
    read(s, '/p/parser.ts');
    const app = render(<App cfg={cfgEn} lang="en" initial={s} daily={0} pollMs={30} />);
    await reviewTab(app);
    expect(app.lastFrame()).not.toContain('still going');
    expect(app.lastFrame()).toContain('Last turn');
    app.unmount();
  });

  it('nor for a turn an older version left open', async () => {
    const t = Date.now() - 3 * 60 * MIN;
    const s: State = { ...newState(), onboarded: true, tips: ['review', 'game', 'learn', 'me'] };
    applyEvents(s, [prompt(t, 'Refactor the parser'), edit(t + 1000, '/p/parser.ts')]);
    Object.assign(s.sessions.s, { status: 'idle', turnStart: undefined });
    read(s, '/p/parser.ts');
    const app = render(<App cfg={cfgEn} lang="en" initial={s} daily={0} pollMs={30} />);
    await reviewTab(app);
    expect(app.lastFrame()).not.toContain('still going');
    expect(app.lastFrame()).toContain('3h ago');
    app.unmount();
  });
});

describe('a newer turn while you are reading', () => {
  it('leaves the card on screen where it is: y must not approve one you never saw', async () => {
    const home = tempHome();
    const t = Date.now() - 5 * MIN;
    const s: State = { ...newState(), onboarded: true, tips: ['review', 'game', 'learn', 'me'] };
    applyEvents(s, [prompt(t, 'first job'), edit(t + 1, '/p/reading.ts'), stop(t + 2)]);
    const app = render(<App cfg={{ ...DEFAULT_CONFIG, style: 'review' as const, bell: false, lang: 'en' }} lang="en" initial={s} daily={0} pollMs={30} />);
    const until = async (check: () => boolean) => {
      for (const end = Date.now() + 3000; !check() && Date.now() < end; ) await new Promise((r) => setTimeout(r, 15));
    };
    await until(() => (app.lastFrame() ?? '').includes('reading.ts'));
    const now = Date.now();
    fs.appendFileSync(path.join(home, 'events.jsonl'), [prompt(now, 'second job', 's2'), edit(now + 1, '/p/unseen.ts', 's2')].map((e) => JSON.stringify(e) + '\n').join(''));
    await until(() => (app.lastFrame() ?? '').includes('Review 2'));
    expect(app.lastFrame()).toContain('Review 2');
    expect(app.lastFrame()).toContain('reading.ts');
    expect(app.lastFrame()).not.toContain('unseen.ts');
    app.unmount();
  });
});

describe('turn titles for waiting files', () => {
  it('keeps the turn of a waiting file, however many turns come after it', () => {
    const s = newState();
    applyEvents(s, [prompt(0, 'morning work'), edit(1, '/p/a.ts'), edit(2, '/p/b.ts'), stop(3)]);
    for (let i = 0; i < MAX_TURNS + 10; i++) applyEvents(s, [prompt(10_000 + i * 100, `chat ${i}`, i % 2 ? 's2' : 's3'), stop(10_050 + i * 100, i % 2 ? 's2' : 's3')]);
    expect(turnByKey(s, 's@0')?.title).toBe('morning work');
    expect(s.turns.length).toBe(MAX_TURNS);
    // Reading both files later still counts as a whole turn read.
    read(s, '/p/a.ts');
    read(s, '/p/b.ts');
    expect(fullTurns(s)).toBe(1);
  });
});

describe('one file, one card per turn', () => {
  it('keeps a file edited 45 times in a turn on one card with its latest 20 edits', () => {
    const s = newState();
    const sigs = applyEvents(s, [prompt(0, 'tune it'), ...Array.from({ length: 45 }, (_, i) => edit(i + 1, '/p/one.ts')), stop(100)]);
    expect(s.review).toHaveLength(1);
    const c = s.review[0];
    expect(1 + (c.more?.length ?? 0)).toBe(20);
    expect(c.older).toBe(25);
    expect(c.more!.at(-1)!.hunks![0].new).toBe('b45'); // the newest edit is there
    expect(c.hunks![0].new).toBe('b26'); // the oldest one still shown
    expect(turnByKey(s, 's@0')?.files).toBe(1);
    expect(s.totals.cards).toBe(1);
    expect(dayOf(s, 1).files).toBe(1);
    expect(sigs.find((x) => x.type === 'turn_done')).toMatchObject({ edits: 45 });
  });

  it('reopens a file Claude changes again after you approved it in the same turn', () => {
    const s = newState();
    applyEvents(s, [prompt(0, 'fix it'), edit(1, '/p/a.ts')]);
    read(s, '/p/a.ts');
    expect(s.totals.reviewed).toBe(1);
    applyEvents(s, [edit(2, '/p/a.ts'), stop(3)]);
    expect(s.review).toHaveLength(1);
    expect(pendingCards(s)).toHaveLength(1);
    expect(1 + (s.review[0].more?.length ?? 0)).toBe(2);
    expect(turnByKey(s, 's@0')?.files).toBe(1);
    expect(s.totals).toMatchObject({ cards: 1, reviewed: 0 }); // pending again, counted once in the end
    read(s, '/p/a.ts');
    expect(s.totals).toMatchObject({ cards: 1, reviewed: 1 });
  });
});

describe('a full review queue', () => {
  it('counts files dropped unread as archived, tells the panel, and the turn is no longer "every file read"', () => {
    const s = newState();
    const n = ECON.maxCards + 20;
    const sigs = applyEvents(s, [prompt(0, 'rename a symbol'), ...Array.from({ length: n }, (_, i) => edit(i + 1, `/p/f${i}.ts`))]);
    expect(s.review).toHaveLength(ECON.maxCards);
    expect(sigs).toContainEqual({ type: 'dropped', t: n, count: 20 });
    expect(s.totals).toMatchObject({ cards: n, skipped: 20, expired: 20 });
    for (const c of pendingCards(s)) applyVerdict(s, c.id, 'ok');
    applyEvents(s, [stop(n + 10)]);
    expect(turnByKey(s, 's@0')?.full).toBeFalsy();
    expect(fullTurns(s)).toBe(0);
    // The stats add up: read + skimmed + skipped + pending = every changed file.
    const T = s.totals;
    expect(T.reviewed + T.flagged + T.skimmed + T.skipped + pendingCards(s).length).toBe(T.cards);
  });
});

describe('a note on a file', () => {
  it('written without reading the change is sent, but earns nothing and is not "read"', () => {
    const s = newState();
    applyEvents(s, [prompt(0, 'fix it'), edit(1, '/p/a.ts')]);
    const xp = s.xp;
    expect(applyVerdict(s, s.review[0].id, 'flag', { note: 'ok', noteId: 'n1', quick: true })).toBe(0);
    expect(s.energy).toBe(10);
    expect(s.xp).toBe(xp);
    expect(s.totals).toMatchObject({ flagged: 0, skimmed: 1 });
    expect(s.review[0]).toMatchObject({ status: 'flag', quick: true, note: 'ok', noteId: 'n1' });
    expect(dayOf(s, Date.now())).toMatchObject({ flagged: 0, skimmed: 1, notes: 1 });
  });

  it('in the panel: n, "ok", Enter at once still goes to Claude, and says it earned nothing', async () => {
    const home = tempHome();
    const t = Date.now();
    fs.writeFileSync(path.join(home, 'events.jsonl'), [prompt(t, 'fix it'), edit(t + 1, '/p/a.ts')].map((e) => JSON.stringify(e)).join('\n') + '\n');
    const cfgEn = { ...DEFAULT_CONFIG, style: 'review' as const, bell: false, lang: 'en' as const };
    const s: State = { ...newState(), onboarded: true, tips: ['review', 'game', 'learn', 'me'] };
    const app = render(<App cfg={cfgEn} lang="en" initial={s} daily={0} pollMs={30} />);
    const until = async (check: () => boolean) => {
      const end = Date.now() + 3000;
      while (!check() && Date.now() < end) await new Promise((r) => setTimeout(r, 15));
    };
    await until(() => (app.lastFrame() ?? '').includes('+ b'));
    await new Promise((r) => setTimeout(r, 50));
    for (const k of ['n', 'o', 'k', '\r']) {
      app.stdin.write(k);
      await new Promise((r) => setTimeout(r, 20));
    }
    await until(() => (app.lastFrame() ?? '').includes('Noted'));
    expect(app.lastFrame()).toContain('Noted');
    expect(app.lastFrame()).not.toContain('+2⚡');
    expect(pendingNotes().map((n) => n.text)).toEqual(['ok']);
    expect(loadState().totals).toMatchObject({ flagged: 0, skimmed: 1 });
    app.unmount();
  });
});

describe('a full review queue in the panel', () => {
  it('says once how many unread changes were archived', async () => {
    const home = tempHome();
    const t = Date.now();
    const evs = [prompt(t, 'rename a symbol'), ...Array.from({ length: ECON.maxCards + 7 }, (_, i) => edit(t + i + 1, `/p/f${i}.ts`))];
    fs.writeFileSync(path.join(home, 'events.jsonl'), evs.map((e) => JSON.stringify(e)).join('\n') + '\n');
    const cfgEn = { ...DEFAULT_CONFIG, style: 'review' as const, bell: false, lang: 'en' as const };
    const s: State = { ...newState(), onboarded: true, tips: ['review', 'game', 'learn', 'me'] };
    const app = render(<App cfg={cfgEn} lang="en" initial={s} daily={0} pollMs={30} />);
    const end = Date.now() + 3000;
    while (!(app.lastFrame() ?? '').includes('archived unread') && Date.now() < end) await new Promise((r) => setTimeout(r, 15));
    expect(app.lastFrame()).toContain('Queue full: 7 older changes were archived unread');
    app.unmount();
  });
});

describe('"whole turn read"', () => {
  it('is granted only once the turn is over, not after reading the first file', () => {
    const s = newState();
    applyEvents(s, [prompt(0, 'six files'), edit(1, '/p/a.ts')]);
    read(s, '/p/a.ts');
    expect(fullTurns(s)).toBe(0);
    applyEvents(s, [2, 3, 4, 5, 6].map((t) => edit(t, `/p/f${t}.ts`)));
    applyEvents(s, [stop(10)]);
    for (const c of pendingCards(s)) applyVerdict(s, c.id, 'skip');
    expect(turnByKey(s, 's@0')?.full).toBeFalsy();
    expect(fullTurns(s)).toBe(0);
  });

  it('is granted when the turn ends, if every file was already read', () => {
    const s = newState();
    applyEvents(s, [prompt(0, 'two files'), edit(1, '/p/a.ts'), edit(2, '/p/b.ts')]);
    read(s, '/p/a.ts');
    read(s, '/p/b.ts');
    expect(fullTurns(s)).toBe(0);
    applyEvents(s, [stop(10)]);
    expect(turnByKey(s, 's@0')?.full).toBe(true);
    expect(fullTurns(s)).toBe(1);
  });

  it('is granted when the last file is read after the turn ended', () => {
    const s = newState();
    applyEvents(s, [prompt(0, 'two files'), edit(1, '/p/a.ts'), edit(2, '/p/b.ts'), stop(10)]);
    read(s, '/p/a.ts');
    expect(fullTurns(s)).toBe(0);
    read(s, '/p/b.ts');
    expect(fullTurns(s)).toBe(1);
  });
});
