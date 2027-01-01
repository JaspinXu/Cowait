import { describe, it, expect, beforeEach } from 'vitest';
import React from 'react';
import { App } from '../src/ui/App.js';
import { newState, type State } from '../src/engine/state.js';
import { applyEvents } from '../src/engine/reducer.js';
import type { EditInfo, IEvent } from '../src/events.js';
import { DEFAULT_CONFIG } from '../src/config.js';
import { tempHome } from './helpers.js';
import { renderSized, widest } from './render.js';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (check: () => boolean, ms = 3000) => {
  const end = Date.now() + ms;
  while (!check() && Date.now() < end) await sleep(15);
};
// Onboarded and past the first-visit tips.
const ready = (): State => ({ ...newState(), onboarded: true, tips: ['review', 'game', 'learn', 'me'] });

beforeEach(() => {
  tempHome();
});

describe('a pane narrower than the panel needs', () => {
  // `cowait split` in an 80-column tmux or iTerm window used to give a 31-32 column pane: every 39-column
  // line wrapped onto two rows, the screen scrolled and stale fragments piled up.
  for (const lang of ['en', 'zh'] as const)
    for (const cols of [32, 39]) {
      it(`says how wide it needs to be instead of drawing a garbled screen (${lang}, ${cols} columns)`, async () => {
        const cfg = { ...DEFAULT_CONFIG, style: 'review' as const, bell: false, lang };
        const app = renderSized(<App cfg={cfg} lang={lang} initial={ready()} daily={0} pollMs={30} />, cols, 24);
        await sleep(80);
        const frame = app.lastFrame();
        expect(widest(frame), frame).toBeLessThanOrEqual(cols);
        expect(frame).toContain(`${cols}`);
        expect(frame).toContain('40');
        expect(frame.split('\n').length, frame).toBeLessThanOrEqual(4);
        expect(frame).not.toContain('Tab ⇄');
        app.unmount();
      });
    }

  it('comes back as soon as the pane is widened', async () => {
    const cfg = { ...DEFAULT_CONFIG, style: 'review' as const, bell: false, lang: 'en' as const };
    const app = renderSized(<App cfg={cfg} lang="en" initial={ready()} daily={0} pollMs={30} />, 32, 24);
    await until(() => app.lastFrame().includes('widen'));
    expect(app.lastFrame()).toContain('widen');
    app.resize(60, 24);
    await until(() => app.lastFrame().includes('Tab ⇄'));
    expect(app.lastFrame()).toContain('Tab ⇄');
    expect(app.lastFrame()).not.toContain('widen');
    app.unmount();
  });

  it('at exactly 40 columns every tab is still in the header', async () => {
    // English, auto mode on and files waiting: the tabs and "auto Tab ⇄" no longer fit side by side.
    const cfg = { ...DEFAULT_CONFIG, style: 'review' as const, bell: false, lang: 'en' as const, autoMode: true };
    const app = renderSized(<App cfg={cfg} lang="en" initial={ready()} daily={0} pollMs={30} />, 40, 24);
    await sleep(80);
    const header = app.lastFrame().split('\n')[1];
    for (const tab of ['Review', 'Play', 'Learn', 'Phone', 'Me']) expect(header, header).toMatch(new RegExp(`\\b${tab}\\b`));
    expect(widest(app.lastFrame())).toBeLessThanOrEqual(40);
    app.unmount();
  });
});

describe('the line that says what a card is about', () => {
  // It is cut from the front, for a long path: at 40 columns "by a command · vs last commit" pushed the file's own name out.
  for (const [lang, short, long] of [['en', 'by a command', 'vs last commit'], ['zh', '命令改的', '对比上次提交']] as const)
    for (const cols of [40, 60, 90])
      it(`has the whole name of the file on it (${lang}, ${cols} columns)`, async () => {
        const st = ready();
        const edit: EditInfo = { file: 'src/components/orders/OrderTable.tsx', kind: 'shell', base: 'c', patch: [{ oldStart: 1, newStart: 1, lines: ['-a', '+b'] }] };
        applyEvents(st, [{ t: Date.now(), k: 'tool', sid: 's', cwd: '', tool: 'Bash', edits: [edit] } as IEvent]);
        const app = renderSized(<App cfg={{ ...DEFAULT_CONFIG, style: 'review' as const, bell: false, lang }} lang={lang} initial={st} daily={0} pollMs={30} />, cols, 24);
        await until(() => app.lastFrame().includes(short));
        const line = app.lastFrame().split('\n').find((l) => l.includes(short)) ?? app.lastFrame();
        expect(line).toContain('OrderTable.tsx');
        expect(line).toContain('+1 -1');
        expect(line.includes(long), line).toBe(cols > 50);
        app.unmount();
      });
});

describe('Debug Dungeon in a 60-column pane', () => {
  // Real play at 60 columns: with "[observed]" on the status row, "⚠ ending turn costs 5 HP" was cut to
  // "⚠ ending turn co…", the one number that decides whether to end the turn.
  for (const lang of ['en', 'zh'] as const)
    it(`shows the whole end-of-turn warning (${lang})`, async () => {
      const { newRun, startBattle } = await import('../src/game/engine.js');
      const run = newRun(7, []);
      startBattle(run, []);
      run.battle!.observed = true;
      run.battle!.enemy.intent = { kind: 'attack', dmg: 5, times: 1 };
      const cfg = { ...DEFAULT_CONFIG, style: 'review' as const, bell: false, lang, autoMode: false };
      const app = renderSized(<App cfg={cfg} lang={lang} initial={{ ...ready(), game: run, arcade: 'dungeon' } as State} daily={0} pollMs={30} />, 60, 26);
      const want = lang === 'zh' ? '结束回合会受到 5 伤害' : 'ending turn costs 5 HP';
      await sleep(60);
      app.stdin.write('	');
      await until(() => app.lastFrame()!.includes(want));
      const frame = app.lastFrame()!;
      expect(frame, frame).toContain(want);
      expect(widest(frame), frame).toBeLessThanOrEqual(60);
      app.unmount();
    });
});
