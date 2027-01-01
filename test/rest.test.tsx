import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import React from 'react';
import { App } from '../src/ui/App.js';
import { DEFAULT_CONFIG, loadConfig, parseSetting, relaxed, type Config } from '../src/config.js';
import { chooseMode } from '../src/engine/predict.js';
import { applyEvents } from '../src/engine/reducer.js';
import { newState, type State } from '../src/engine/state.js';
import { statusLine } from '../src/statusline.js';
import { helpContent, setResting, t, type Key } from '../src/i18n.js';
import { appendLine } from '../src/fsutil.js';
import { paths } from '../src/paths.js';
import type { IEvent } from '../src/events.js';
import { renderSized } from './render.js';
import { tempHome } from './helpers.js';
import * as i18n from '../src/i18n.js';

// "Take a break" (the default): games come first and cost nothing, changes wait quietly on their tab.

beforeEach(() => {
  tempHome();
});
afterEach(() => setResting(false));

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(ok: () => boolean, what: string, ms = 4000) {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error(`never: ${what}`);
    await wait(15);
  }
}
const emit = (e: Partial<IEvent> & { k: IEvent['k'] }) => appendLine(paths.events(), JSON.stringify({ t: Date.now(), sid: 's', cwd: '/proj', ...e }));
const edit = (file: string) => emit({ k: 'tool', tool: 'Edit', edit: { file, kind: 'edit', hunks: [{ old: 'a', new: 'b' }] } } as never);
const open = (cfg: Partial<Config> = {}, initial: Partial<State> = {}, cols = 60, rows = 26) =>
  renderSized(<App cfg={{ ...DEFAULT_CONFIG, bell: false, lang: 'en', style: 'relax', motion: false, ...cfg }} lang="en" initial={{ ...newState(), onboarded: true, tips: ['review', 'game', 'learn', 'me'], ...initial }} daily={0} pollMs={30} />, cols, rows);
type Panel = ReturnType<typeof open>;
const see = (a: Panel, text: string) => until(() => a.lastFrame()!.includes(text), text);
/** The same for a text that may be wrapped over several lines. */
const flat = (s: string) => s.replace(/[\s│]/g, '');
const read = (a: Panel, text: string) => until(() => flat(a.lastFrame()!).includes(flat(text)), text);
/** The tab that is open: the panel marks it, and its body is on screen. */
const onGames = (a: Panel) => a.lastFrame()!.includes('Friday Ship') && a.lastFrame()!.includes('Debug Dungeon');

describe('resting', () => {
  it('a turn neither takes you off the games nor shows a number, and ends in one line', async () => {
    const a = open();
    await see(a, 'Friday Ship');
    emit({ k: 'prompt', p: 'do it' } as never);
    await see(a, 'Claude is working');
    edit('/proj/a.ts');
    edit('/proj/b.ts');
    await wait(150);
    expect(onGames(a)).toBe(true);
    expect(a.lastFrame()).not.toMatch(/Review \d/);
    emit({ k: 'tool', tool: 'Bash', bash: { cmd: 'npm test', test: true, result: 'pass' } } as never);
    emit({ k: 'stop' } as never);
    await see(a, 'Claude is done: 2 files changed, tests pass');
    expect(a.lastFrame()).toContain('Enter to see it');
    expect(onGames(a)).toBe(true);
    a.stdin.write('z');
    await until(() => !a.lastFrame()!.includes('Claude is done'), 'the line goes');
    expect(onGames(a)).toBe(true);
  });

  it('Enter on that line opens what changed, and the next turn brings the games back', async () => {
    const a = open();
    await see(a, 'Friday Ship');
    emit({ k: 'prompt', p: 'do it' } as never);
    edit('/proj/a.ts');
    emit({ k: 'stop' } as never);
    await see(a, 'Claude is done: 1 file changed');
    a.stdin.write('\r');
    await see(a, 'a.ts');
    emit({ k: 'prompt', p: 'more' } as never);
    await until(() => onGames(a), 'the games again');
  });

  /** Claude changes a file and is done; Enter opens what changed. */
  const look = async (a: Panel) => {
    emit({ k: 'prompt', p: 'do it' } as never);
    edit('/proj/a.ts');
    emit({ k: 'stop' } as never);
    await see(a, 'Claude is done: 1 file changed');
    a.stdin.write('\r');
    await see(a, 'a.ts');
    await see(a, 'Esc back'); // its keys are on screen, so it takes them
  };

  it('Esc goes back to what you were doing: the card you were on, the line of the scene you were at', async () => {
    const a = open();
    await see(a, 'Friday Ship');
    a.stdin.write('\t');
    await see(a, 'flip');
    await look(a);
    a.stdin.write('\x1b');
    await see(a, 'flip');
    a.unmount();

    tempHome();
    const b = open();
    await see(b, 'Friday Ship');
    b.stdin.write('1');
    await see(b, 'Enter start · Esc game list');
    b.stdin.write('\r');
    await see(b, 'Lin · CTO');
    await see(b, 'Enter next');
    b.stdin.write(' ');
    await see(b, 'Jay · CEO');
    await look(b);
    b.stdin.write('\x1b');
    await see(b, 'Jay · CEO');
    await see(b, 'Enter next');
    // The same after a look at the other games.
    b.stdin.write('\x1b');
    await until(() => onGames(b), 'the list');
    await see(b, 'pick a game');
    b.stdin.write('1');
    await see(b, 'Jay · CEO');
  });

  it('Esc leads to the games if you came by Tab, and closes a note before it leaves', async () => {
    const a = open();
    await see(a, 'Friday Ship');
    await look(a);
    a.stdin.write('n');
    await see(a, 'Esc cancel');
    a.stdin.write('\x1b');
    await until(() => !a.lastFrame()!.includes('Esc cancel'), 'the note closes');
    expect(a.lastFrame()).toContain('a.ts');
    for (const body of ['github.com', 'Friday Ship', 'flip', 'Which phone', 'a.ts']) {
      a.stdin.write('\t');
      await see(a, body);
    }
    await see(a, 'Esc back');
    a.stdin.write('\x1b');
    await until(() => onGames(a), 'the games');
  });

  it('with everything put away you are back where you were, too', async () => {
    const a = open();
    await see(a, 'Friday Ship');
    a.stdin.write('\t');
    await see(a, 'flip');
    await look(a);
    a.stdin.write('Y');
    await see(a, 'All seen');
    await see(a, 'flip');
    // Nothing left to see there, and the way back is still on screen.
    for (const body of ['Which phone', 'Esc back · m note to Claude']) {
      a.stdin.write('\t');
      await see(a, body);
    }
  });

  it('following the changes, Esc leaves them where they are', async () => {
    const a = open({ style: 'review' });
    await until(() => a.lastFrame()!.includes('Review'), 'the panel');
    emit({ k: 'prompt', p: 'do it' } as never);
    edit('/proj/a.ts');
    await see(a, 'a.ts');
    expect(a.lastFrame()).not.toContain('Esc back');
    a.stdin.write('\x1b');
    await wait(150);
    expect(a.lastFrame()).toContain('a.ts');
  });

  it('says when the tests fail, and when Claude only talked', async () => {
    const a = open();
    await see(a, 'Friday Ship');
    emit({ k: 'prompt', p: 'do it' } as never);
    edit('/proj/a.ts');
    emit({ k: 'tool', tool: 'Bash', bash: { cmd: 'npm test', test: true, result: 'fail' } } as never);
    emit({ k: 'stop' } as never);
    await see(a, 'Claude is done: 1 file changed, but tests fail');
    a.stdin.write('z');
    emit({ k: 'prompt', p: 'why?' } as never);
    await until(() => !a.lastFrame()!.includes('tests fail'), 'the line goes');
    emit({ k: 'stop' } as never);
    await see(a, 'Claude has answered');
  });

  it('a narrow pane still says that the tests fail, in both languages', async () => {
    for (const [lang, said] of [['en', '2 files changed, but tests fail'], ['zh', '动了 2 个文件，但测试没过']] as const) {
      tempHome();
      const a = open({ lang }, {}, 40, 24);
      await see(a, t(lang, 'fr_title'));
      emit({ k: 'prompt', p: 'do it' } as never);
      edit('/proj/a.ts');
      edit('/proj/b.ts');
      emit({ k: 'tool', tool: 'Bash', bash: { cmd: 'npm test', test: true, result: 'fail' } } as never);
      emit({ k: 'stop' } as never);
      await read(a, said);
      a.unmount();
    }
  });

  it('stays on the tab you picked when Claude starts', async () => {
    const a = open();
    await see(a, 'Friday Ship');
    a.stdin.write('\t');
    await see(a, 'flip');
    emit({ k: 'prompt', p: 'do it' } as never);
    await see(a, 'Claude is working');
    await wait(120);
    expect(a.lastFrame()).toContain('flip');
  });

  it('every game starts without any energy', async () => {
    for (const [key, go, seen] of [['2', '\r', 'HP'], ['3', 'p', 'practice'], ['4', '\r', 'line 1/5']] as const) {
      tempHome();
      const a = open({}, { energy: 0 });
      await see(a, 'Friday Ship');
      a.stdin.write(key);
      await until(() => !onGames(a), `game ${key}`);
      await wait(60);
      expect(a.lastFrame()).not.toContain('⚡');
      a.stdin.write(go);
      await until(() => new RegExp(seen, 'i').test(a.lastFrame()!), seen);
      a.unmount();
    }
  });

  it('who came to play without hooking up is told how, on the games tab', async () => {
    const start = (style: 'relax' | 'review', cols: number, rows: number) =>
      renderSized(<App cfg={{ ...DEFAULT_CONFIG, bell: false, lang: 'en', style, motion: false }} lang="en" initial={{ ...newState(), onboarded: true, tips: ['game'] }} daily={0} pollMs={30} setupHint cwd="/proj" />, cols, rows) as Panel;
    for (const [cols, rows] of [[60, 26], [40, 20]]) {
      const a = start('relax', cols, rows);
      await read(a, t('en', 'gm_setup_hook'));
      expect(a.lastFrame()).toContain('4 Code Sprint');
      a.unmount();
    }
    // Following the changes, the panel opens on their tab, which says it.
    const b = start('review', 60, 26);
    await see(b, 'Review');
    b.stdin.write('\t');
    await until(() => onGames(b), 'the games');
    expect(b.lastFrame()).not.toContain('press i');
  });
});

describe('the question', () => {
  it('is asked once after the welcome; Enter takes a break', async () => {
    const a = open({ style: '' });
    await see(a, 'While Claude works, I want to');
    a.stdin.write('\r');
    await until(() => onGames(a), 'the games');
    expect(loadConfig().style).toBe('relax');
  });

  it('2 follows the changes', async () => {
    const a = open({ style: '' });
    await see(a, 'While Claude works, I want to');
    a.stdin.write('2');
    await see(a, 'Review');
    await until(() => !onGames(a) && !a.lastFrame()!.includes('I want to'), 'the changes');
    expect(loadConfig().style).toBe('review');
    expect(a.lastFrame()).toContain('⚡');
  });

  it('what Claude finished while it was up is said after the answer, and the answer stays an answer', async () => {
    const a = open({ style: '' });
    await see(a, 'While Claude works, I want to');
    emit({ k: 'prompt', p: 'do it' } as never);
    edit('/proj/a.ts');
    emit({ k: 'stop' } as never);
    await see(a, 'Claude is waiting for you');
    await wait(100);
    expect(a.lastFrame()).not.toContain('1 file changed');
    a.stdin.write('\r');
    await see(a, 'Claude is done: 1 file changed');
    expect(onGames(a)).toBe(true);
    expect(loadConfig().style).toBe('relax');
  });

  it('marks following for someone who has been reading all along', async () => {
    const s = newState();
    const a = open({ style: '' }, { totals: { ...s.totals, reviewed: 12 } });
    await see(a, 'While Claude works, I want to');
    expect(a.lastFrame()).toMatch(/▸ 2 /);
    a.stdin.write('\x1b');
    await until(() => loadConfig().style === 'review', 'kept');
  });

  it.each([[60, 26], [40, 20], [80, 24]])('both answers fit %i × %i, in both languages', async (cols, rows) => {
    for (const lang of ['zh', 'en'] as const) {
      const a = open({ style: '', lang }, {}, cols, rows);
      await see(a, t(lang, 'style_review'));
      // Every line of the second answer, and where to change it later.
      expect(a.lastFrame()!.split('\n').length).toBeLessThanOrEqual(rows);
      expect(a.lastFrame()!.replace(/\s/g, '')).toContain(t(lang, 'style_later').replace(/\s/g, ''));
      a.unmount();
    }
  });
});

describe('the help', () => {
  it.each(['relax', 'review'] as const)('fits 60 × 26 down to its last line, in both languages (%s)', async (style) => {
    for (const lang of ['zh', 'en'] as const) {
      const a = open({ style, lang });
      await see(a, 'Tab');
      a.stdin.write('?');
      await see(a, t(lang, 'help_close'));
      await read(a, helpContent(lang).sections.at(-1)!.rows.at(-1)![1]);
      a.unmount();
    }
  });
});

describe('the setting', () => {
  it('is one of two, and none asks again', () => {
    expect(relaxed(DEFAULT_CONFIG)).toBe(true);
    expect(parseSetting('style', 'Review')).toBe('review');
    expect(parseSetting('style', 'none')).toBe('');
    expect(parseSetting('style', 'work')).toBeUndefined();
  });

  it('decides where the panel opens, changes waiting or not', () => {
    const s = newState();
    applyEvents(s, [{ t: 1, k: 'tool', sid: 's', cwd: '/p', tool: 'Edit', edit: { file: '/p/a.ts', kind: 'edit', hunks: [{ old: 'a', new: 'b' }] } } as IEvent]);
    expect(chooseMode(s, DEFAULT_CONFIG, 5_000)).toBe('game');
    expect(chooseMode(s, { ...DEFAULT_CONFIG, style: 'review' }, 5_000)).toBe('review');
    expect(statusLine({}, s, 'en', true)).not.toMatch(/⚡|review/);
    expect(statusLine({}, s, 'en')).toMatch(/⚡.*to review/);
  });

  it('no text of the panel talks of energy, or of reading as a duty, while you rest', () => {
    setResting(true);
    // Shown only to those who follow the changes, or before the choice.
    const notShown = new Set<string>(['style_review_d', 'gm_poor', 'gm_poor_any', 'fr_cost', 'done_pending', 'fr_insight_off', 'fr_insight_hint', 'daily', 'expired', 'dropped', 'rc_read', 'rc_hi', 'rc_mid', 'rc_lo', 'me_week']);
    for (const lang of ['zh', 'en'] as const)
      for (const key of i18n.KEYS as Key[]) {
        if (notShown.has(key)) continue;
        expect(t(lang, key), `${lang} ${key}`).not.toMatch(/⚡|不算审过|not counted|认真看|回来看|已通过|back to review|Approved/);
      }
    for (const lang of ['zh', 'en'] as const) expect(JSON.stringify(helpContent(lang))).not.toContain('⚡');
  });
});
