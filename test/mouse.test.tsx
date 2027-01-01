import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { App } from '../src/ui/App.js';
import { newState } from '../src/engine/state.js';
import { loadState } from '../src/engine/store.js';
import { DEFAULT_CONFIG } from '../src/config.js';
import { dispatchMouse, hintParts, installMouse, setInjector, splitMouse, watchMouse, KEY, type MouseEvent } from '../src/ui/mouse.js';
import { tempHome } from './helpers.js';
import { clickOn, renderSized, widest } from './render.js';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (check: () => boolean, ms = 3000) => {
  const end = Date.now() + ms;
  while (!check() && Date.now() < end) await sleep(15);
};

describe('mouse reports', () => {
  it('cuts SGR reports out of the input and keeps the keys around them', () => {
    const { keys, events } = splitMouse('a\x1b[<0;31;10M\x1b[<0;31;10mb\x1b[<65;5;2M\x1b[<64;5;2M\x1b[<2;1;1M');
    expect(keys).toBe('ab');
    expect(events).toEqual([
      { kind: 'click', x: 30, y: 9 },
      { kind: 'wheel', x: 4, y: 1, dir: 1 },
      { kind: 'wheel', x: 4, y: 1, dir: -1 },
      { kind: 'right', x: 0, y: 0 },
    ]);
  });

  it('ignores drags and leaves arrow keys alone', () => {
    expect(splitMouse('\x1b[<32;3;3M').events).toEqual([]);
    expect(splitMouse('\x1b[A\x1b[B').keys).toBe('\x1b[A\x1b[B');
  });

  it('holds back a report cut right after its ESC, and still lets an Esc key through', async () => {
    const chunks: string[] = [];
    const stdin = Object.assign(new EventEmitter(), { read: () => chunks.shift() ?? null }) as unknown as NodeJS.ReadStream;
    const seen: MouseEvent[] = [];
    watchMouse((e) => seen.push(e));
    const off = installMouse(stdin, { write: () => true } as unknown as NodeJS.WriteStream);
    try {
      // A burst split after the second report's ESC: no Escape key, no "[<0;5;6M" typed.
      chunks.push('\x1b[<0;3;4M\x1b');
      expect(stdin.read()).toBeNull();
      chunks.push('[<0;5;6M');
      expect(stdin.read()).toBeNull();
      await sleep(5);
      expect(seen.map((e) => `${e.x},${e.y}`)).toEqual(['2,3', '4,5']);
      // An Esc key arrives on its own and goes straight through.
      chunks.push('\x1b');
      expect(stdin.read()).toBe('\x1b');
      // A key, then Esc in the same chunk: the Esc follows a moment later.
      chunks.push('a\x1b');
      expect(stdin.read()).toBe('a');
      await sleep(80);
      expect(stdin.read()).toBe('\x1b');
    } finally {
      off();
      watchMouse(null);
    }
  });

  it('turns a footer hint into buttons', () => {
    const parts = hintParts('y fine · n tell Claude · ←→ files · 1-4 pick · Esc back · ⌫ undo');
    const buttons = parts.filter((p) => p.keys).map((p) => [p.key, p.keys]);
    expect(buttons).toEqual([
      ['y', 'y'],
      ['n', 'n'],
      ['←', KEY.left],
      ['→', KEY.right],
      ['Esc', KEY.esc],
      ['⌫', KEY.backspace],
    ]);
    expect(parts.find((p) => p.label.startsWith('1-4'))?.keys).toBeUndefined();
  });
});

describe('clicking in the panel', () => {
  let app: ReturnType<typeof renderSized>;
  beforeEach(() => {
    tempHome();
  });
  afterEach(() => {
    setInjector(null);
    app?.unmount();
  });

  const open = async () => {
    app = renderSized(<App cfg={{ ...DEFAULT_CONFIG, style: 'review' as const, bell: false, lang: 'en' }} lang="en" initial={{ ...newState(), onboarded: true }} daily={0} pollMs={30} />, 60, 26);
    setInjector((k) => app.stdin.write(k));
    await until(() => app.lastFrame().includes('Review'));
    await sleep(30);
  };

  it('switches tabs, opens and closes help, and explains the counters', async () => {
    await open();
    await clickOn(app, ' Play ');
    await until(() => app.lastFrame().includes('Friday Ship'));
    expect(app.lastFrame()).toContain('Friday Ship');

    await clickOn(app, ' Learn ');
    await until(() => app.lastFrame().includes('Q:'));
    expect(app.lastFrame()).toContain('Q:');

    // The footer's "? help" is a button.
    // Right after a tab switch the buttons' places can lag the frame on a loaded machine (pitfall 17):
    // if nothing happened, click again.
    await clickOn(app, '? help');
    await until(() => app.lastFrame().includes('Two currencies'), 1500);
    if (!app.lastFrame().includes('Two currencies')) {
      await clickOn(app, '? help');
      await until(() => app.lastFrame().includes('Two currencies'));
    }
    expect(app.lastFrame()).toContain('Two currencies');
    // Anywhere on the help page closes it.
    await clickOn(app, 'Two currencies');
    await until(() => !app.lastFrame().includes('Two currencies'));
    expect(app.lastFrame()).not.toContain('Two currencies');

    await clickOn(app, '⚡');
    await until(() => app.lastFrame().includes('energy: earned'));
    expect(app.lastFrame()).toContain('energy: earned');
  });

  for (const lang of ['en', 'zh'] as const)
    it(`clicking the counters explains both ⚡ and 💰 in a 60-column pane (${lang})`, async () => {
      app = renderSized(<App cfg={{ ...DEFAULT_CONFIG, style: 'review' as const, bell: false, lang }} lang={lang} initial={{ ...newState(), onboarded: true }} daily={0} pollMs={30} />, 60, 26);
      setInjector((k) => app.stdin.write(k));
      await until(() => app.lastFrame().includes('⚡'));
      await clickOn(app, '💰');
      const energy = lang === 'en' ? 'energy' : '能量';
      await until(() => app.lastFrame().includes(energy));
      expect(app.lastFrame()).toContain(energy);
      // The 💰 half: what a Claude turn and passing tests pay.
      expect(app.lastFrame()).toContain('+10');
      expect(widest(app.lastFrame())).toBeLessThanOrEqual(60);
    });

  it('opens a game from the list, and a right click goes back', async () => {
    await open();
    await clickOn(app, ' Play ');
    await until(() => app.lastFrame().includes('Friday Ship'));
    await clickOn(app, 'Debug Dungeon');
    await until(() => app.lastFrame().includes('o overtime'));
    expect(app.lastFrame()).toContain('o overtime');
    await clickOn(app, 'o overtime', 'right');
    await until(() => app.lastFrame().includes('Friday Ship'));
    expect(app.lastFrame()).toContain('Stack Puzzle');
  });

  it('clicking Enter in the game list footer opens the selected game', async () => {
    await open();
    await clickOn(app, ' Play ');
    await until(() => app.lastFrame().includes('Friday Ship'));
    const footer = () => app.lastFrame().split('\n').at(-1) ?? '';
    await until(() => footer().includes('Enter'));
    // The list is drawn before its key handler is attached (docs/pitfalls.md, 17): let it attach.
    await sleep(50);
    const y = app.lastFrame().split('\n').length - 1;
    const x = footer().indexOf('Enter') + 2;
    dispatchMouse({ kind: 'click', x, y });
    await until(() => loadState().arcade !== null);
    expect(loadState().arcade).toBe('friday');
  });

  it('plays a Friday Ship scene with clicks only', async () => {
    app = renderSized(
      <App cfg={{ ...DEFAULT_CONFIG, style: 'review' as const, bell: false, lang: 'en', motion: false }} lang="en" initial={{ ...newState(), onboarded: true }} daily={0} pollMs={30} />,
      60,
      30,
    );
    setInjector((k) => app.stdin.write(k));
    await until(() => app.lastFrame().includes('Review'));
    await clickOn(app, ' Play ');
    await until(() => app.lastFrame().includes('Friday Ship'));
    // The list entry, not the first-visit tip above it (which mentions Friday Ship too).
    await clickOn(app, '1 Friday Ship');
    await until(() => app.lastFrame().includes('start a new week'));
    await clickOn(app, 'start a new week');
    await until(() => app.lastFrame().includes('Welcome to Lighthouse'));
    // Clicking the scene moves the conversation on until the choices appear.
    for (let i = 0; i < 8 && !app.lastFrame().includes('Read the codebase first'); i++) await clickOn(app, 'Lin');
    expect(app.lastFrame()).toContain('Read the codebase first');
    await clickOn(app, 'Read the codebase first');
    await until(() => app.lastFrame().includes('You chose'));
    expect(app.lastFrame()).toContain('Code +1');
  });

  it('reviews with clicks: a file chip, then the y button', async () => {
    const t = Date.now();
    app = renderSized(<App cfg={{ ...DEFAULT_CONFIG, style: 'review' as const, bell: false, lang: 'en' }} lang="en" initial={{ ...newState(), onboarded: true }} daily={0} pollMs={30} />, 60, 26);
    setInjector((k) => app.stdin.write(k));
    const emit = (ev: object) => fs.appendFileSync(path.join(process.env.COWAIT_HOME!, 'events.jsonl'), JSON.stringify(ev) + '\n');
    emit({ t, k: 'prompt', sid: 's', cwd: '/proj', p: 'Two files' });
    ['alpha.ts', 'beta.ts'].forEach((f, i) =>
      emit({ t: t + 1 + i, k: 'tool', sid: 's', cwd: '/proj', tool: 'Edit', edit: { file: `/proj/${f}`, kind: 'edit', hunks: [{ old: 'a', new: 'b' }] } }),
    );
    await until(() => app.lastFrame().includes('beta.ts'));
    // The file header shows the open file; the chip row picks another one.
    await clickOn(app, 'beta.ts');
    await until(() => /^beta\.ts /m.test(app.lastFrame()));
    expect(app.lastFrame()).toMatch(/^beta\.ts /m);
    await sleep(900);
    await clickOn(app, 'y ok');
    await until(() => app.lastFrame().includes('+1⚡'));
    expect(app.lastFrame()).toContain('+1⚡');
  });

  const typeIn = async (text: string) => {
    for (const ch of text) {
      app.stdin.write(ch);
      await sleep(20);
    }
  };

  it('a right click or the wheel does not cancel or type into an open note', async () => {
    await open();
    await typeIn('m');
    await until(() => app.lastFrame().includes('Note to Claude'));
    await typeIn('half');
    await until(() => app.lastFrame().includes('Note to Claude: half'));
    // In Windows Terminal a right click pastes; it must not turn into Esc here.
    // One at a time: the fake terminal keeps only the last of two writes in a row.
    dispatchMouse({ kind: 'right', x: 50, y: 20 });
    await sleep(120);
    expect(app.lastFrame()).toContain('Note to Claude: half');
    dispatchMouse({ kind: 'wheel', x: 50, y: 20, dir: 1 });
    await sleep(120);
    expect(app.lastFrame()).toContain('Note to Claude: half');
  });

  it('clicking the "Claude finished" alert while writing a note only closes the alert', async () => {
    await open();
    await typeIn('m');
    await until(() => app.lastFrame().includes('Note to Claude'));
    await typeIn('half');
    const home = process.env.COWAIT_HOME!;
    const t = Date.now();
    const emit = (ev: object) => fs.appendFileSync(path.join(home, 'events.jsonl'), JSON.stringify(ev) + '\n');
    emit({ t, k: 'prompt', sid: 's', cwd: '/p' });
    emit({ t: t + 1, k: 'stop', sid: 's', cwd: '/p' });
    await until(() => app.lastFrame().includes('Claude finished'));
    await clickOn(app, 'Claude finished');
    await until(() => !app.lastFrame().includes('Claude finished'));
    expect(app.lastFrame()).toContain('Note to Claude: half');
    expect(fs.existsSync(path.join(home, 'feedback')) ? fs.readdirSync(path.join(home, 'feedback')) : []).toEqual([]);
  });

  it('flips a setting with a click', async () => {
    await open();
    await clickOn(app, ' Me ');
    await until(() => app.lastFrame().includes('s settings'));
    await clickOn(app, 's settings');
    await until(() => app.lastFrame().includes('Mouse clicks'));
    await clickOn(app, 'Mouse clicks');
    await until(() => /Mouse clicks.*off/.test(app.lastFrame()));
    expect(app.lastFrame()).toMatch(/Mouse clicks.*off/);
  });
});
