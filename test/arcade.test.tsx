/** The Play tab with saves it has to survive: an old Friday week, a broken game, a puzzle at midnight. */
import { describe, it, expect, beforeEach } from 'vitest';
import React, { useState } from 'react';
import { render } from 'ink-testing-library';
import { DEFAULT_CONFIG } from '../src/config.js';
import { localDay, newState, type State } from '../src/engine/state.js';
import { beginShift, checkRun, newWeek, STORY, type FridayRun } from '../src/game/friday.js';
import { newRun } from '../src/game/engine.js';
import { dailyPuzzle, newPuzzleRun, solve } from '../src/game/stack.js';
import { Game } from '../src/ui/Game.js';
import stringWidth from 'string-width';
import { tempHome } from './helpers.js';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (check: () => boolean, ms = 3000) => {
  const end = Date.now() + ms;
  while (!check() && Date.now() < end) await sleep(15);
};

beforeEach(() => {
  tempHome();
});

/** The Play tab as App shows it, with state kept the way App keeps it (a fresh copy per change). */
function mount(initial: State, now: number, size = { width: 60, height: 24 }) {
  const box = { st: initial, toasts: [] as string[] };
  let setNow: (n: number) => void = () => {};
  function Harness() {
    const [st, setSt] = useState(initial);
    const [at, setAt] = useState(now);
    setNow = setAt;
    const update = (fn: (s: State) => void) => {
      const s = structuredClone(box.st);
      fn(s);
      box.st = s;
      setSt(s);
    };
    return (
      <Game
        st={st}
        update={update}
        cfg={{ ...DEFAULT_CONFIG, style: 'review' as const, motion: false, lang: 'en' }}
        lang="en"
        active
        blocked={() => false}
        width={size.width}
        height={size.height}
        now={at}
        busy={false}
        setTyping={() => {}}
        setupHint={false}
        toast={(text) => box.toasts.push(text)}
        setHint={() => {}}
        setCfg={() => {}}
        focusTurn={null}
        clearFocus={() => {}}
      />
    );
  }
  const app = render(<Harness />);
  return { app, box, setNow: (n: number) => setNow(n) };
}

const ready = (): State => ({ ...newState(), onboarded: true, tips: ['review', 'game', 'learn', 'me'] });

/** A week in the middle of Monday's shift, as a save from an older script might hold it. */
function midShift(): FridayRun {
  const r = newWeek(7);
  beginShift(r);
  return r;
}

describe('Friday Ship saves from another version of the script', () => {
  it('a current card the script no longer has restarts the day instead of crashing the panel', async () => {
    const r = midShift();
    const first = r.card!;
    r.card = 'no_such_card';
    r.today = [{ card: first, choice: 0, delta: {} }];
    // Today's free shift was this one.
    const { app, box } = mount({ ...ready(), arcade: 'friday', friday: r, fridayFree: localDay(Date.now()) }, Date.now());
    await until(() => box.st.friday?.phase === 'intro');
    expect(app.lastFrame()).not.toMatch(/ERROR|TypeError/);
    expect(box.st.friday).toMatchObject({ day: 1, phase: 'intro', card: null, today: [] });
    expect(box.st.friday!.meters).toEqual(r.start);
    // The cards of the lost shift come back; the free shift of the day is given back too.
    expect(box.st.friday!.used).not.toContain(first);
    expect(box.st.fridayFree).toBe('');
    expect(box.toasts.join(' ')).toMatch(/starts over/i);
    expect(app.lastFrame()).toContain('Enter start the shift');
    app.unmount();
  });

  it("an end-of-day report naming a removed card shows the rest of the day's picks", async () => {
    const r = midShift();
    const real = STORY.order.find((id) => STORY.cards[id].options.length)!;
    Object.assign(r, { phase: 'report', card: null, today: [{ card: 'no_such_card', choice: 0, delta: {} }, { card: real, choice: 0, delta: { q: 1 } }] });
    const { app } = mount({ ...ready(), arcade: 'friday', friday: r }, Date.now());
    await sleep(80);
    const f = app.lastFrame()!;
    expect(f).not.toMatch(/ERROR|TypeError/);
    expect(f).toContain(STORY.cards[real].options[0].label.en.slice(0, 20));
    app.unmount();
  });

  it('a game that breaks on its save shows a message and Esc goes back to the list', async () => {
    const g = newRun(3, []);
    g.battle!.enemy.id = 'no_such_enemy' as any;
    const { app, box } = mount({ ...ready(), arcade: 'dungeon', game: g }, Date.now());
    await sleep(80);
    expect(app.lastFrame()).toMatch(/hit a problem/i);
    app.stdin.write('\x1b');
    await until(() => box.st.arcade === null);
    expect(box.st.arcade).toBeNull();
    await until(() => (app.lastFrame() ?? '').includes('Friday Ship'));
    expect(app.lastFrame()).toContain('Stack Puzzle');
    app.unmount();
  });
});

describe('Friday Ship portraits at any panel size', () => {
  // Real report: in a 45 x 30 split (the default 40% of a laptop-sized window) nobody was drawn at all.
  const withColour = async (value: string, body: () => Promise<void>) => {
    const was = process.env.FORCE_COLOR;
    process.env.FORCE_COLOR = value;
    try {
      await body();
    } finally {
      if (was === undefined) delete process.env.FORCE_COLOR;
      else process.env.FORCE_COLOR = was;
    }
  };

  it.each([
    [45, 26],
    [40, 14],
    [60, 20],
    [30, 24],
    [100, 12],
  ])('%i x %i draws whoever speaks, inside the panel', (width, height) =>
    withColour('1', async () => {
      const { app } = mount({ ...ready(), arcade: 'friday', friday: midShift() }, Date.now(), { width, height });
      await until(() => /[▀▄]/.test(app.lastFrame() ?? ''));
      const frame = app.lastFrame()!;
      expect(frame).toMatch(/[▀▄]/);
      const rows = frame.split('\n');
      expect(rows.length).toBeLessThanOrEqual(height);
      for (const r of rows) expect(stringWidth(r), r).toBeLessThanOrEqual(width);
      app.unmount();
    }),
  );

  it('shows all four meters whole in a 40-column panel, with three cells each instead of five', async () => {
    // Five cells each take 44 columns in English: the Trust meter was cut off at the panel's edge.
    const { app } = mount({ ...ready(), arcade: 'friday', friday: midShift() }, Date.now(), { width: 40, height: 14 });
    await until(() => (app.lastFrame() ?? '').includes('Trust'));
    const row = app.lastFrame()!.split('\n').find((r) => r.includes('Trust'))!;
    expect(row).toMatch(/Code [█▌░]{3} Ship [█▌░]{3} Team [█▌░]{3} Trust [█▌░]{3}/);
    app.unmount();
    const wide = mount({ ...ready(), arcade: 'friday', friday: midShift() }, Date.now(), { width: 60, height: 24 });
    await until(() => (wide.app.lastFrame() ?? '').includes('Trust'));
    expect(wide.app.lastFrame()).toMatch(/Trust [█▌░]{5}/);
    wide.app.unmount();
  });

  it('draws no one without colours (a grey silhouette would be all it could show)', () =>
    withColour('0', async () => {
      const { app } = mount({ ...ready(), arcade: 'friday', friday: midShift() }, Date.now(), { width: 60, height: 24 });
      await sleep(120);
      expect(app.lastFrame()).not.toMatch(/[▀▄]/);
      app.unmount();
    }));
});

describe('checking a saved Friday week', () => {
  it('leaves a sound week alone, tidies ids nothing reads, and drops a week whose ending is gone', () => {
    const ok = midShift();
    expect(checkRun(ok)).toEqual({ run: ok, fixed: null });
    const queued = { ...newWeek(2), queue: [{ card: 'no_such_card', day: 3 }] };
    expect(checkRun(queued)).toMatchObject({ run: { queue: [], phase: 'intro' }, fixed: null });
    expect(checkRun({ ...newWeek(3), phase: 'ending', ending: 'no_such_ending' })).toEqual({ run: null, fixed: 'dropped' });
    expect(checkRun({ ...newWeek(4), day: 9 })).toEqual({ run: null, fixed: 'dropped' });
  });
});

describe('the daily Stack Puzzle across midnight', () => {
  const at = (y: number, m: number, d: number, h: number, min: number, s = 0) => new Date(y, m - 1, d, h, min, s).getTime();
  const D = '2026-12-07';

  it('a puzzle being played at midnight stays on screen and counts for the day it was started', async () => {
    const run = newPuzzleRun(dailyPuzzle(D), 'daily', at(2026, 12, 7, 23, 58), D);
    const { app, box, setNow } = mount({ ...ready(), arcade: 'puzzle', puzzle: run }, at(2026, 12, 7, 23, 59, 50));
    await sleep(60);
    expect(app.lastFrame()).toContain('Goal');
    setNow(at(2026, 12, 8, 0, 0, 5));
    await sleep(60);
    expect(app.lastFrame()).toContain('Goal');
    for (const b of solve(run.puzzle.start, run.puzzle.target, run.puzzle.buttons)!) {
      app.stdin.write(String(b + 1));
      await sleep(30);
    }
    await until(() => !!box.st.puzzle?.solved);
    expect(box.st.days[D]?.puzzle ?? 0).toBeGreaterThan(0);
    expect(box.st.days['2026-12-08']?.puzzle ?? 0).toBe(0);
    app.unmount();
  });

  it("the menu the next day offers to finish yesterday's puzzle", async () => {
    const run = newPuzzleRun(dailyPuzzle(D), 'daily', at(2026, 12, 7, 23, 58), D);
    const { app, box } = mount({ ...ready(), arcade: 'puzzle', puzzle: run }, at(2026, 12, 8, 9, 0));
    await sleep(60);
    expect(app.lastFrame()).toMatch(/yesterday/i);
    app.stdin.write('y');
    await until(() => (app.lastFrame() ?? '').includes('Goal'));
    expect(app.lastFrame()).toContain('Goal');
    expect(box.st.puzzle!.day).toBe(D);
    app.unmount();
  });
});

describe('the end of a Friday Ship week', () => {
  it('is not skipped by Enter pressed again and again: the title card and the menu wait a moment', async () => {
    // Real play: quick presses went from an ending's last line to a new, paid week unseen.
    const r: FridayRun = { ...newWeek(5), phase: 'ending', ending: 'crash', card: null };
    const { app, box } = mount({ ...ready(), arcade: 'friday', friday: r, fridayFree: localDay(Date.now()), energy: 10 }, Date.now());
    await sleep(80);
    // Through the ending's lines to its title card.
    for (let i = 0; i < 20 && !app.lastFrame()!.includes('Ending:'); i++) {
      app.stdin.write('\r');
      await sleep(30);
    }
    expect(app.lastFrame()).toContain('Ending:');
    app.stdin.write('\r'); // at once: ignored
    await sleep(60);
    expect(box.st.friday).not.toBeNull();
    await sleep(750);
    app.stdin.write('\r'); // now: back to the menu
    await until(() => box.st.friday === null);
    expect(box.st.friday).toBeNull();
    app.stdin.write('\r'); // at once again: no new week, no energy spent
    await sleep(60);
    expect(box.st.friday).toBeNull();
    expect(box.st.energy).toBe(10);
    await sleep(750);
    app.stdin.write('\r'); // a deliberate Enter starts the next week's shift (today's free one is used: 2⚡)
    await until(() => box.st.friday !== null);
    expect(box.st.energy).toBe(8);
    app.unmount();
  });
});
