import { describe, it, expect, beforeEach } from 'vitest';
import React from 'react';
import fs from 'node:fs';
import path from 'node:path';
import { render } from 'ink-testing-library';
import { App } from '../src/ui/App.js';
import { newState, type State } from '../src/engine/state.js';
import { chooseDeck, loadState } from '../src/engine/store.js';
import { DEFAULT_CONFIG } from '../src/config.js';
import { tempHome } from './helpers.js';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (check: () => boolean, ms = 5000) => {
  const end = Date.now() + ms;
  while (!check() && Date.now() < end) await sleep(15);
};
const cfgEn = { ...DEFAULT_CONFIG, style: 'review' as const, bell: false, lang: 'en' as const };
const ready = (): State => ({ ...newState(), onboarded: true, tips: ['review', 'game', 'learn', 'me'] });

let home: string;
beforeEach(() => {
  home = tempHome();
});

describe('`cowait learn` while the panel is open', () => {
  it('the new deck becomes the current one and stays so', async () => {
    const deck = { id: 'rust-lifetimes', title: { zh: 'Rust 生命周期', en: 'Rust lifetimes' }, cards: [{ id: 'q1', q: 'What is a lifetime?', a: 'How long a borrow lives.' }], generated: true };
    const app = render(<App cfg={cfgEn} lang="en" initial={ready()} daily={0} pollMs={30} />);
    await sleep(100);
    // What the command does once the deck is written.
    fs.mkdirSync(path.join(home, 'decks'), { recursive: true });
    fs.writeFileSync(path.join(home, 'decks', 'rust-lifetimes.json'), JSON.stringify(deck));
    chooseDeck('rust-lifetimes');
    // Claude keeps working meanwhile, and the panel saves what it folds in.
    const t = Date.now();
    fs.appendFileSync(path.join(home, 'events.jsonl'), JSON.stringify({ t, k: 'prompt', sid: 's', cwd: '/p' }) + '\n' + JSON.stringify({ t: t + 1, k: 'stop', sid: 's', cwd: '/p' }) + '\n');
    await until(() => loadState().totals.turns === 1, 6000);
    expect(loadState().totals.turns).toBe(1);
    expect(loadState().learnDeck).toBe('rust-lifetimes');
    app.unmount();
  }, 10000);
});

describe('saving progress from the panel', () => {
  it('keeps running when a save fails, says so, and saves once it can', async () => {
    // Something stops state.json from being replaced (a full disk, a program holding it).
    const file = path.join(home, 'state.json');
    fs.mkdirSync(file);
    const app = render(<App cfg={cfgEn} lang="en" initial={ready()} daily={0} pollMs={30} />);
    await until(() => (app.lastFrame() ?? '').includes("Couldn't save"));
    expect(app.lastFrame()).toContain("Couldn't save");
    expect(app.lastFrame()).toContain('Review');
    // The problem clears up: the next save goes through without a restart.
    fs.rmSync(file, { recursive: true });
    await until(() => fs.existsSync(file) && fs.statSync(file).isFile(), 8000);
    expect(loadState().onboarded).toBe(true);
    app.unmount();
  }, 15000);

  it('shows every start-up notice, one after another', async () => {
    const app = render(<App cfg={cfgEn} lang="en" initial={ready()} daily={0} pollMs={30} notice={['first notice', 'second notice']} />);
    await until(() => (app.lastFrame() ?? '').includes('first notice'));
    expect(app.lastFrame()).toContain('first notice');
    expect(app.lastFrame()).not.toContain('second notice'); // one line each, so neither is cut off
    await until(() => (app.lastFrame() ?? '').includes('second notice'), 6000);
    expect(app.lastFrame()).toContain('second notice');
    app.unmount();
  }, 10000);
});
