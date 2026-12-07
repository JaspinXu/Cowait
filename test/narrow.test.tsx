import { describe, it, expect, beforeEach } from 'vitest';
import React from 'react';
import { App } from '../src/ui/App.js';
import { newState, type State } from '../src/engine/state.js';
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
        const cfg = { ...DEFAULT_CONFIG, bell: false, lang };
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
    const cfg = { ...DEFAULT_CONFIG, bell: false, lang: 'en' as const };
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
    const cfg = { ...DEFAULT_CONFIG, bell: false, lang: 'en' as const, autoMode: true };
    const app = renderSized(<App cfg={cfg} lang="en" initial={ready()} daily={0} pollMs={30} />, 40, 24);
    await sleep(80);
    const header = app.lastFrame().split('\n')[1];
    for (const tab of ['Review', 'Play', 'Learn', 'Phone', 'Me']) expect(header, header).toMatch(new RegExp(`\\b${tab}\\b`));
    expect(widest(app.lastFrame())).toBeLessThanOrEqual(40);
    app.unmount();
  });
});
