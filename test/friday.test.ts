import { describe, it, expect } from 'vitest';
import stringWidth from 'string-width';
import chalk from 'chalk';
import {
  CAST,
  ENDINGS,
  METERS,
  STORY,
  advance,
  beginShift,
  choose,
  endingFor,
  newWeek,
  nextDay,
  optionMeters,
  parseStory,
  type Cond,
  type FridayRun,
} from '../src/game/friday.js';
import { SPRITES } from '../src/game/fridayArt.js';
import { canDrawPixels, frameOf, pixelRows } from '../src/ui/Pixel.js';

type Policy = 'random' | 'insight' | ((r: FridayRun, options: number) => number);

/** Play a week to its end. `insight` sees every option's effects and keeps the meters even. */
function play(seed: number, policy: Policy): FridayRun {
  const r = newWeek(seed);
  let x = seed * 7 + 1;
  const rnd = () => (x = (Math.imul(x, 1103515245) + 12345) >>> 0) / 4294967296;
  for (let step = 0; step < 500 && r.phase !== 'ending'; step++) {
    if (r.phase === 'intro') beginShift(r);
    else if (r.phase === 'report') nextDay(r);
    else if (r.phase === 'react') advance(r);
    else {
      const c = STORY.cards[r.card!];
      let pick = Math.floor(rnd() * c.options.length);
      if (typeof policy === 'function') pick = policy(r, c.options.length);
      else if (policy === 'insight') {
        let best = -Infinity;
        c.options.forEach((_, i) => {
          const d = optionMeters(r, c.id, i);
          const after = METERS.map((m) => r.meters[m] + (d[m] ?? 0));
          const score = Math.min(...after) * 10 + after.reduce((a, b) => a + b, 0);
          if (score > best) [best, pick] = [score, i];
        });
      }
      choose(r, pick);
    }
  }
  return r;
}

const flagsIn = (cs: Cond[]) => cs.filter((c) => c.kind === 'flag').map((c) => (c as { flag: string }).flag);

describe('Friday Ship: the script', () => {
  const cards = Object.values(STORY.cards);
  const allLines = [
    ...cards.flatMap((c) => [...c.lines, ...c.options.flatMap((o) => o.lines)]),
    ...STORY.endings.flatMap((e) => e.lines),
  ];

  it('every reference points somewhere: speakers, scheduled cards, flags', () => {
    const set = new Set<string>();
    const read = new Set<string>();
    const scheduled = new Set<string>();
    for (const c of cards) {
      flagsIn(c.if).forEach((f) => read.add(f));
      for (const fx of [...c.fx, ...c.options.flatMap((o) => o.fx)]) {
        fx.set.forEach((f) => set.add(f));
        fx.clear.forEach((f) => read.add(f));
        flagsIn(fx.if).forEach((f) => read.add(f));
        for (const l of fx.later) {
          expect(STORY.cards[l.card], `@${l.card} in ${c.id}`).toBeDefined();
          expect(STORY.cards[l.card].later, `${l.card} is scheduled, so it must be a later card`).toBe(true);
          scheduled.add(l.card);
        }
      }
      for (const l of [...c.lines, ...c.options.flatMap((o) => o.lines)]) flagsIn(l.if).forEach((f) => read.add(f));
    }
    for (const e of STORY.endings) [...flagsIn(e.if), ...e.lines.flatMap((l) => flagsIn(l.if))].forEach((f) => read.add(f));
    for (const f of read) expect(set.has(f), `flag "${f}" is read but never set`).toBe(true);
    for (const f of set) expect(read.has(f), `flag "${f}" is set but never read`).toBe(true);
    for (const c of cards.filter((c) => c.later)) expect(scheduled.has(c.id), `${c.id} is never scheduled`).toBe(true);
    for (const l of allLines) expect(l.who === '-' || CAST.includes(l.who as any)).toBe(true);
    for (const w of CAST) expect(SPRITES[w], `portrait for ${w}`).toBeDefined();
  });

  it('every card offers a choice, and every way out has an ending', () => {
    for (const c of cards) expect(c.options.length, c.id).toBeGreaterThanOrEqual(2);
    for (const m of METERS) expect(STORY.endings.filter((e) => e.over === m)).toHaveLength(1);
    const last = STORY.endings[STORY.endings.length - 1];
    expect(last.over).toBeNull();
    expect(last.if).toEqual([]);
    for (const d of [1, 2, 3, 4, 5]) expect(STORY.days[d]).toBeDefined();
  });

  it('keeps lines short and choices a few words', () => {
    for (const l of allLines) {
      expect(stringWidth(l.text.zh), l.text.zh).toBeLessThanOrEqual(64);
      expect(l.text.en.length, l.text.en).toBeLessThanOrEqual(100);
    }
    for (const c of cards)
      for (const o of c.options) {
        expect(stringWidth(o.label.zh), o.label.zh).toBeLessThanOrEqual(26);
        expect(o.label.en.length, o.label.en).toBeLessThanOrEqual(34);
      }
  });

  it('reports script mistakes with their line number', () => {
    expect(() => parseStory('card a day=1\nsay nobody hi | hi')).toThrow(/line 2.*unknown speaker/);
    expect(() => parseStory('card a\nsay lin 只有中文')).toThrow(/line 2.*zh \| en/);
    expect(() => parseStory('card a\nopt x | x\nfx q+1 banana')).toThrow(/line 3.*bad effect/);
  });
});

describe('Friday Ship: a week', () => {
  it('is deterministic for a seed', () => {
    expect(play(7, 'random')).toEqual(play(7, 'random'));
  });

  it('always ends, on an ending that exists', () => {
    for (let i = 0; i < 300; i++) {
      const r = play(i, 'random');
      expect(r.phase).toBe('ending');
      expect(ENDINGS).toContain(r.ending);
    }
  });

  it('is survivable by reading carefully, not by mashing keys, and every ending can happen', () => {
    const N = 1500;
    const seen = new Set<string>();
    const survive = (policy: Policy) => {
      let ok = 0;
      for (let i = 0; i < N; i++) {
        const r = play(5000 + i, policy);
        seen.add(r.ending!);
        if (!STORY.endings.find((e) => e.id === r.ending)!.over) ok++;
      }
      return ok / N;
    };
    const random = survive('random');
    const careful = survive('insight');
    console.log(`Friday Ship: random player survives ${(random * 100).toFixed(0)}%, careful player ${(careful * 100).toFixed(0)}%`);
    expect(random).toBeGreaterThan(0.25);
    expect(random).toBeLessThan(0.75);
    expect(careful).toBeGreaterThan(0.85);
    expect([...seen].sort()).toEqual([...ENDINGS].sort());
  });

  it('a choice on Monday comes back on Wednesday', () => {
    // Let Pip merge its own PRs on Monday, and skip the alerting: the orders table goes on Wednesday.
    const pickBy = (want: Record<string, number>) => (r: FridayRun) => want[r.card!] ?? 0;
    const r = newWeek(3);
    const policy = pickBy({ automerge: 0, alerts: 1, bigpr_auto: 1 });
    const seenCards: string[][] = [];
    while (r.phase !== 'ending' && r.day <= 3) {
      if (r.phase === 'intro') {
        beginShift(r);
        seenCards[r.day] = [];
      } else if (r.phase === 'report') nextDay(r);
      else if (r.phase === 'react') advance(r);
      else {
        seenCards[r.day].push(r.card!);
        if (r.card === 'droptable') {
          // It came up with the damage done: no alerts, so Ms Ho found out first.
          expect(r.shown).toMatchObject({ q: -2, t: -2 });
          break;
        }
        choose(r, policy(r));
      }
    }
    expect(seenCards[3]?.[0]).toBe('droptable');
  });

  it('the team gets a day of work done, and a meter at zero ends the week', () => {
    const r = newWeek(11);
    beginShift(r);
    const before = r.meters.p;
    while (r.phase === 'card' || r.phase === 'react') {
      if (r.phase === 'card') choose(r, 0);
      else advance(r);
    }
    expect(r.phase).toBe('report');
    expect(r.worked).toEqual({ p: 1 });
    expect(r.meters.p - r.start.p).toBe(r.today.reduce((a, x) => a + (x.delta.p ?? 0), 0) + 1);
    expect(before).toBe(5);

    const z = newWeek(12);
    beginShift(z);
    z.meters.t = 0;
    expect(endingFor(z).id).toBe('walk');
  });
});

describe('Friday Ship: portraits', () => {
  it('every portrait is 28 x 28, its patches stay inside it and use its own colours', () => {
    for (const [who, s] of Object.entries(SPRITES)) {
      expect(s.base, who).toHaveLength(28);
      for (const row of s.base) expect(row).toHaveLength(28);
      const keys = new Set(['.', ...Object.keys(s.palette)]);
      for (const row of s.base) for (const k of row) expect(keys.has(k), `${who}: ${k}`).toBe(true);
      for (const p of [s.smile, s.frown, s.talk, s.blink]) {
        if (!p) continue;
        for (const tok of p.split(' ')) {
          const [x, y, k] = tok.split(',');
          expect(Number(x)).toBeLessThan(28);
          expect(Number(y)).toBeLessThan(28);
          expect(keys.has(k), `${who}: ${tok}`).toBe(true);
        }
      }
      const f = frameOf(s, 'smile', true, true);
      expect(pixelRows(f, s.palette)).toHaveLength(14);
    }
  });

  it('draws two pixels per cell with half blocks, leaving transparent ones empty', () => {
    const rows = pixelRows(['ab.', 'a..'], { a: '#000000', b: '#ffffff' });
    expect(rows).toHaveLength(1);
    expect(rows[0].map((s) => s.text).join('')).toBe('▀▀ ');
    expect(rows[0][0]).toMatchObject({ fg: '#000000', bg: '#000000' });
    expect(rows[0][1]).toMatchObject({ fg: '#ffffff', bg: undefined });
  });

  it('draws portraits exactly when the renderer draws colour, whatever NO_COLOR says', () => {
    // Ink colours through chalk, which does not read NO_COLOR: with NO_COLOR set the rest of the
    // panel is still in colour, so the portraits must be too. With colour really off, none.
    const level = chalk.level;
    const saved = process.env.NO_COLOR;
    try {
      process.env.NO_COLOR = '1';
      chalk.level = 3;
      expect(canDrawPixels()).toBe(true);
      delete process.env.NO_COLOR;
      chalk.level = 0;
      expect(canDrawPixels()).toBe(false);
    } finally {
      chalk.level = level;
      if (saved === undefined) delete process.env.NO_COLOR;
      else process.env.NO_COLOR = saved;
    }
  });
});
