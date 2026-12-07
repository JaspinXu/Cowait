import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import React from 'react';
import fs from 'node:fs';
import path from 'node:path';
import { App } from '../src/ui/App.js';
import { newState } from '../src/engine/state.js';
import { DEFAULT_CONFIG } from '../src/config.js';
import { dispatchMouse, hintParts, setInjector, splitMouse, KEY } from '../src/ui/mouse.js';
import { tempHome } from './helpers.js';
import { clickOn, renderSized } from './render.js';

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
    app = renderSized(<App cfg={{ ...DEFAULT_CONFIG, bell: false, lang: 'en' }} lang="en" initial={{ ...newState(), onboarded: true }} daily={0} pollMs={30} />, 60, 26);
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
    await clickOn(app, '? help');
    await until(() => app.lastFrame().includes('Two currencies'));
    expect(app.lastFrame()).toContain('Two currencies');
    // Anywhere on the help page closes it.
    await clickOn(app, 'Two currencies');
    await until(() => !app.lastFrame().includes('Two currencies'));
    expect(app.lastFrame()).not.toContain('Two currencies');

    await clickOn(app, '⚡');
    await until(() => app.lastFrame().includes('energy: earned'));
    expect(app.lastFrame()).toContain('energy: earned');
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

  it('plays a Friday Ship scene with clicks only', async () => {
    app = renderSized(
      <App cfg={{ ...DEFAULT_CONFIG, bell: false, lang: 'en', motion: false }} lang="en" initial={{ ...newState(), onboarded: true }} daily={0} pollMs={30} />,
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
    app = renderSized(<App cfg={{ ...DEFAULT_CONFIG, bell: false, lang: 'en' }} lang="en" initial={{ ...newState(), onboarded: true }} daily={0} pollMs={30} />, 60, 26);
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
