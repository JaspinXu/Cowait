import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import React from 'react';
import fs from 'node:fs';
import path from 'node:path';
import { render } from 'ink-testing-library';
import { App, projectFolder, mergeRewards } from '../src/ui/App.js';
import { localDay, newState, type State } from '../src/engine/state.js';
import { loadState } from '../src/engine/store.js';
import { DEFAULT_CONFIG, loadConfig, saveConfig } from '../src/config.js';
import { pendingNotes } from '../src/feedback.js';
import { weekKey } from '../src/engine/progress.js';
import { solve, type PuzzleRun } from '../src/game/stack.js';
import { t } from '../src/i18n.js';
import { allDecks } from '../src/learn/decks.js';
import { editor, type EditorCommand } from '../src/editor.js';
import { tempDir, tempHome } from './helpers.js';
import { renderSized, widest } from './render.js';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let home: string;
const emit = (ev: object) => fs.appendFileSync(path.join(home, 'events.jsonl'), JSON.stringify(ev) + '\n');
const cfgEn = { ...DEFAULT_CONFIG, style: 'review' as const, bell: false, lang: 'en' as const };
const editEv = (t: number, file: string, old: string, next: string, cwd = '/proj', sid = 's') => ({
  t,
  k: 'tool',
  sid,
  cwd,
  tool: 'Edit',
  edit: { file, kind: 'edit', hunks: [{ old, new: next }] },
});
/** Someone who has used the panel before: no welcome screen. */
// Onboarded and past the first-visit tips (they have their own test).
const ready = (): State => ({ ...newState(), onboarded: true, tips: ['review', 'game', 'learn', 'me'] });
const typeKeys = async (app: { stdin: { write: (s: string) => void } }, keys: string, gap = 15) => {
  for (const k of keys) {
    app.stdin.write(k);
    await sleep(gap);
  }
};
/** Wait (up to 3 s) until `check` holds: slow CI machines need longer than a fixed sleep. */
const until = async (check: () => boolean, ms = 3000) => {
  const end = Date.now() + ms;
  while (!check() && Date.now() < end) await sleep(15);
};
type Term = { stdin: { write: (s: string) => void }; lastFrame: () => string | undefined };
/**
 * Press a key that changes the screen, then wait for the new screen. A key sent before React has
 * mounted the next tab would reach the old one, so tests must not race ahead of the render.
 */
const press = async (app: Term, key: string, shows: string) => {
  // The header ticks ("working 3s") and the last line holds toasts, which come and go on their
  // own (an achievement, say): neither says whether the key arrived.
  const screen = () => (app.lastFrame() ?? '').split('\n').slice(1, -1).join('\n');
  const before = screen();
  app.stdin.write(key);
  await until(() => (app.lastFrame() ?? '').includes(shows), 1500);
  // On a slow CI runner the key can still beat the handler of the screen it was meant for (the
  // screen is drawn before its handler attaches). Nothing moved: it was lost, send it again.
  if (!(app.lastFrame() ?? '').includes(shows) && screen() === before) {
    app.stdin.write(key);
    await until(() => (app.lastFrame() ?? '').includes(shows));
  }
  expect(app.lastFrame()).toContain(shows);
  // The new screen is drawn before its key handler is attached: let it attach.
  await sleep(50);
};

beforeEach(() => {
  home = tempHome();
});

describe('panel', () => {
  it('walks through review → alert → play → learn → me', async () => {
    const app = render(<App cfg={cfgEn} lang="en" initial={ready()} daily={0} pollMs={30} />);
    await sleep(80);
    expect(app.lastFrame()).toContain('Waiting for Claude');

    // Claude starts a turn and edits two files.
    const t = Date.now();
    emit({ t, k: 'prompt', sid: 's', cwd: '/proj', p: 'Fix the null check' });
    emit(editEv(t + 1, '/proj/src/a.ts', 'const x = 1;', 'const x = 2;'));
    emit(editEv(t + 2, '/proj/src/b.ts', 'return a;', 'return a ?? null;'));
    await sleep(120);
    let f = app.lastFrame()!;
    expect(f).toContain('Claude is working');
    expect(f).toContain('Fix the null check');
    expect(f).toContain('src/a.ts');
    expect(f).toContain('+ const x = 2;');
    expect(f).toContain('- const x = 1;');
    expect(f).toContain('Review 2');
    expect(f).toContain('● a.ts');
    expect(f).toContain('● b.ts');

    // Approve the first file after actually reading it.
    await sleep(800);
    app.stdin.write('y');
    await sleep(60);
    f = app.lastFrame()!;
    expect(f).toContain('✓ +1⚡');
    expect(f).toContain('✓ a.ts');
    expect(f).toContain('src/b.ts');
    expect(loadState().totals.reviewed).toBe(1);
    // The first real review unlocks an achievement, announced after the feedback.
    expect(loadState().achievements.first_review).toBeGreaterThan(0);

    // Flag the second one with a note for Claude, after reading it (a note on an unread change pays nothing).
    await sleep(800);
    await press(app, 'n', 'Tell Claude');
    app.stdin.write('please keep undefined');
    await sleep(40);
    expect(app.lastFrame()).toContain('please keep undefined');
    app.stdin.write('\r');
    await sleep(60);
    expect(pendingNotes().map((n) => [n.text, n.file, n.cwd])).toEqual([['please keep undefined', 'src/b.ts', '/proj']]);
    expect(app.lastFrame()).toContain('Claude sees it on its very next step');
    expect(loadState().totals.flagged).toBe(1);

    // Claude finishes → alert with what the turn did.
    emit({ t: t + 5000, k: 'stop', sid: 's', cwd: '/proj' });
    await until(() => (app.lastFrame() ?? '').includes('Claude finished'));
    f = app.lastFrame()!;
    expect(f).toContain('Claude finished');
    expect(f).toContain('2 files changed');
    expect(f).toContain('+3💰');
    app.stdin.write('x'); // any key dismisses
    await until(() => !(app.lastFrame() ?? '').includes('Claude finished'));
    expect(app.lastFrame()).not.toContain('Claude finished');
    expect(app.lastFrame()).toContain('All caught up');

    // Play: the game list, then a Debug Dungeon run. Every screen change waits for the new
    // screen (press), and every state change for the saved state: fixed sleeps flake on slow CI.
    await press(app, '\t', 'Stack Puzzle');
    expect(app.lastFrame()).toContain('Friday Ship');
    await press(app, '2', 'gear shop'); // not 'Debug Dungeon': the list shows that too
    const before = loadState().energy;
    await press(app, 'n', 'Floor 1/6');
    expect(app.lastFrame()).toContain('Hand');
    expect(loadState().energy).toBe(before - 3);
    const focus = loadState().game!.battle!.focus;
    app.stdin.write('1');
    await until(() => loadState().game!.battle!.focus < focus);
    expect(loadState().game!.battle!.focus).toBeLessThan(focus);
    app.stdin.write('e');
    await until(() => loadState().game!.battle!.turn === 2);
    expect(loadState().game!.battle!.turn).toBe(2);
    await press(app, '\x1b', 'Stack Puzzle'); // back to the list; the run is kept
    expect(app.lastFrame()).toContain('Floor 1/6');
    expect(loadState().game).not.toBeNull();

    // Learn: flip a card, think about it, rate it.
    await press(app, '\t', 'Q:');
    await press(app, ' ', 'A:');
    await sleep(1600); // counted from the flip
    app.stdin.write('2');
    await until(() => loadState().totals.learned === 1);
    expect(loadState().totals.learned).toBe(1);

    // Phone (pick your phone first), then Me: level, streak, quests.
    await press(app, '\t', 'Which phone');
    await press(app, '\t', 'Lv.');
    f = app.lastFrame()!;
    expect(f).toContain('streak');
    expect(f).toContain("Today's quests");

    // Help overlay and auto toggle.
    await press(app, '?', 'Two currencies');
    app.stdin.write('x');
    await until(() => !(app.lastFrame() ?? '').includes('Two currencies'));
    await sleep(20);
    expect(app.lastFrame()).toContain('auto Tab');
    app.stdin.write('a');
    await until(() => !(app.lastFrame() ?? '').includes('auto Tab'));
    expect(app.lastFrame()).not.toContain('auto Tab');
    app.unmount();
  }, 15_000); // it reads two changes long enough to count

  it('never drops keystrokes when typing fast (no re-render between keys)', async () => {
    const app = render(<App cfg={cfgEn} lang="en" initial={ready()} daily={0} pollMs={30} />);
    emit(editEv(Date.now(), '/p/x.ts', 'a', 'b', '/p'));
    await until(() => (app.lastFrame() ?? '').includes('x.ts'));
    await press(app, '\t', 'Stack Puzzle'); // leave review…
    app.stdin.write('\t');
    app.stdin.write('\t');
    app.stdin.write('\t');
    app.stdin.write('\t'); // …and come back
    await until(() => (app.lastFrame() ?? '').includes('x.ts'));
    await sleep(50);
    // Fast typing is about the note box: once it is open, nothing between keys.
    await press(app, 'n', 'Tell Claude');
    for (const ch of 'returning 201 breaks 前端') app.stdin.write(ch);
    app.stdin.write('\r');
    await sleep(60);
    expect(pendingNotes().map((n) => n.text)).toEqual(['returning 201 breaks 前端']);
    app.unmount();
  });

  it('an alert popping up while typing a note does not swallow keys', async () => {
    const app = render(<App cfg={cfgEn} lang="en" initial={ready()} daily={0} pollMs={20} />);
    const t = Date.now();
    emit({ t, k: 'prompt', sid: 's', cwd: '/p' });
    emit(editEv(t + 1, '/p/x.ts', 'a', 'b', '/p'));
    await until(() => (app.lastFrame() ?? '').includes('x.ts'));
    await press(app, 'n', 'Tell Claude');
    app.stdin.write('ke');
    emit({ t: t + 9000, k: 'stop', sid: 's', cwd: '/p' }); // Claude finishes mid-sentence
    await until(() => (app.lastFrame() ?? '').includes('Claude finished'));
    expect(app.lastFrame()).toContain('Claude finished');
    for (const ch of 'ep 200') app.stdin.write(ch);
    app.stdin.write('\r');
    await until(() => pendingNotes().length > 0);
    expect(pendingNotes().map((n) => n.text)).toEqual(['keep 200']);
    // Once the note is sent, the next key dismisses the alert as usual.
    app.stdin.write('x');
    await sleep(40);
    expect(app.lastFrame()).not.toContain('Claude finished');
    app.unmount();
  });

  it('shows the daily bonus without blocking, and flags a session that needs approval', async () => {
    const cfg = { ...DEFAULT_CONFIG, style: 'review' as const, bell: false, lang: 'zh' as const };
    const app = render(<App cfg={cfg} lang="zh" initial={ready()} daily={5} pollMs={30} />);
    await sleep(60);
    expect(app.lastFrame()).toContain('今天第一次打开 +5⚡');
    const t = Date.now();
    emit({ t, k: 'prompt', sid: 's', cwd: '/p' });
    emit({ t: t + 1, k: 'notify', sid: 's', cwd: '/p', msg: 'Claude needs your permission to use Bash' });
    await sleep(120);
    expect(app.lastFrame()).toContain('Claude 在等你确认');
    app.unmount();
  });

  it('tells you when a turn ended on an API error (a usage limit, say), once, with the reason', async () => {
    const bells: string[] = [];
    const write = process.stdout.write;
    process.stdout.write = ((chunk: any, ...rest: any[]) => {
      if (chunk === '\x07') {
        bells.push(chunk);
        return true;
      }
      return (write as any).call(process.stdout, chunk, ...rest);
    }) as typeof process.stdout.write;
    try {
      const app = render(<App cfg={{ ...cfgEn, bell: true }} lang="en" initial={ready()} daily={0} pollMs={30} />);
      const t = Date.now();
      emit({ t, k: 'prompt', sid: 's', cwd: '/proj', p: 'Refactor the parser' });
      emit(editEv(t + 1, '/proj/a.ts', 'a', 'b'));
      await until(() => (app.lastFrame() ?? '').includes('Claude is working'));
      emit({ t: t + 2, k: 'stop', sid: 's', cwd: '/proj', err: 'rate_limit', why: 'Claude usage limit reached. Your limit will reset at 5pm' });
      await until(() => (app.lastFrame() ?? '').includes('stopped on an error'));
      const f = app.lastFrame()!;
      expect(f).toContain('Claude stopped on an error: Claude usage limit reached');
      expect(f).not.toContain('Claude finished');
      expect(f).not.toContain('Claude is working');
      // Claude Code then tells us it resumed by itself: no second alert, no second bell.
      emit({ t: t + 3, k: 'notify', sid: 's', cwd: '/proj', msg: 'Continuing your task', nt: 'quota_auto_resume_fired' });
      await sleep(150);
      expect(bells).toHaveLength(1);
      expect(loadState().coins).toBe(0);
      app.unmount();
    } finally {
      process.stdout.write = write;
    }
  });

  it('a new version toast is readable whole in a 60-column pane, even for the long installer command', async () => {
    const command = 'irm https://github.com/JaspinXu/Cowait/releases/latest/download/install.ps1 | iex';
    const app = renderSized(
      <App cfg={{ ...cfgEn, updateCheck: true }} lang="en" initial={ready()} daily={0} pollMs={30} checkUpdate={async () => ({ version: '9.9.9', command })} />,
      60,
      26,
    );
    await until(() => app.lastFrame().includes('9.9.9'));
    const f = app.lastFrame();
    expect(f).toContain('Cowait 9.9.9 is out');
    expect(f).toContain('cowait update');
    expect(widest(f)).toBeLessThanOrEqual(60);
    app.unmount();
  });

  it('says so when it brought the hooks up to date on start, after the daily bonus', async () => {
    const app = render(<App cfg={cfgEn} lang="en" initial={ready()} daily={5} pollMs={30} notice="Cowait’s hooks now use the new format" />);
    await sleep(60);
    expect(app.lastFrame()).toContain('+5⚡');
    await until(() => (app.lastFrame() ?? '').includes('hooks now use the new format'), 4000);
    app.unmount();
  });
});

describe('first run', () => {
  it('welcomes a new user and hooks up the project with one key', async () => {
    const proj = tempDir('proj-');
    const app = render(<App cfg={cfgEn} lang="en" initial={newState()} daily={0} pollMs={30} setupHint cwd={proj} />);
    await sleep(60);
    let f = app.lastFrame()!;
    expect(f).toContain('Welcome to Cowait');
    expect(f).toContain('Hook up this project');
    // L switches the language right there.
    app.stdin.write('L');
    await sleep(60);
    expect(app.lastFrame()).toContain('欢迎使用 Cowait');
    app.stdin.write('L');
    await sleep(60);
    app.stdin.write('\r');
    await sleep(80);
    const settings = JSON.parse(fs.readFileSync(path.join(proj, '.claude', 'settings.local.json'), 'utf8'));
    expect(Object.keys(settings.hooks)).toContain('PostToolUse');
    expect(loadState().onboarded).toBe(true);
    f = app.lastFrame()!;
    expect(f).not.toContain('Welcome to Cowait');
    expect(f).toContain('Hooked up');
    app.unmount();
  });

  it('before the first change, Review only says how it will get there: no level or quests yet', async () => {
    const app = render(<App cfg={cfgEn} lang="en" initial={ready()} daily={0} pollMs={30} />);
    await until(() => (app.lastFrame() ?? '').includes('Nothing to review yet'));
    expect(app.lastFrame()).not.toContain("Today's quests");
    // Claude starts its first turn: the panel says where its files will appear.
    emit({ t: Date.now(), k: 'prompt', sid: 's', cwd: '/proj', p: 'add a cart' });
    await until(() => (app.lastFrame() ?? '').includes('Claude is working'));
    expect(app.lastFrame()).toContain('show up here as it goes');
    expect(app.lastFrame()).not.toContain("Today's quests");
    app.unmount();
    // Once changes have come and gone, the empty tab shows the day's progress again.
    const seen = ready();
    seen.totals.cards = 3;
    const back = render(<App cfg={cfgEn} lang="en" initial={seen} daily={0} pollMs={30} />);
    await until(() => (back.lastFrame() ?? '').includes("Today's quests"));
    back.unmount();
  });

  it('until the first change, d on the empty Review opens the demo (and only there)', async () => {
    let asked = 0;
    const app = render(<App cfg={cfgEn} lang="en" initial={ready()} daily={0} pollMs={30} onDemo={() => asked++} />);
    await until(() => (app.lastFrame() ?? '').includes('d shows the demo'));
    await press(app, '\t', 'Friday Ship');
    app.stdin.write('d');
    await sleep(80);
    expect(asked).toBe(0);
    await press(app, '\u001b[Z', 'd shows the demo');
    app.stdin.write('d');
    await until(() => asked === 1);
    app.unmount();
    // Once a real change has come in, d is nothing on Review and the line is gone.
    const seen = ready();
    seen.totals.cards = 2;
    const back = render(<App cfg={cfgEn} lang="en" initial={seen} daily={0} pollMs={30} onDemo={() => asked++} />);
    await until(() => (back.lastFrame() ?? '').includes("Today's quests"));
    expect(back.lastFrame()).not.toContain('d shows the demo');
    back.stdin.write('d');
    await sleep(80);
    expect(asked).toBe(1);
    back.unmount();
  });

  it('after a reset, offers to hook up again when nothing is hooked, even if Claude Code was heard from before', async () => {
    // state.json lost (no backup) after `cowait uninstall`: an old event log means "no setup hint",
    // but the welcome screen must not claim Cowait is hooked into Claude Code.
    const proj = tempDir('proj-');
    const app = render(<App cfg={cfgEn} lang="en" initial={newState()} daily={0} pollMs={30} setupHint={false} hooked={false} cwd={proj} />);
    await until(() => (app.lastFrame() ?? '').includes('Welcome to Cowait'));
    const f = app.lastFrame()!;
    expect(f).toContain('Hook up this project');
    expect(f).not.toContain('Hooked into Claude Code');
    app.unmount();
  });

  it('after hooking up, the Review tab says what to do until Claude Code sends its first event', async () => {
    const proj = tempDir('proj-');
    const app = render(<App cfg={cfgEn} lang="en" initial={newState()} daily={0} pollMs={30} setupHint cwd={proj} />);
    await until(() => (app.lastFrame() ?? '').includes('Welcome to Cowait'));
    app.stdin.write('\r');
    await until(() => loadState().onboarded);
    // Long after the "hooked up" toast is gone.
    await sleep(3000);
    expect(app.lastFrame()).toContain('Nothing after that?');
    emit({ t: Date.now(), k: 'prompt', sid: 's', cwd: proj });
    await until(() => !(app.lastFrame() ?? '').includes('Nothing after that?'));
    expect(app.lastFrame()).not.toContain('Nothing after that?');
    app.unmount();
  });

  it('L on the welcome screen switches the language on the first press while it is still on auto', async () => {
    const app = render(<App cfg={{ ...cfgEn, lang: 'auto' }} lang="zh" initial={newState()} daily={0} pollMs={30} />);
    await until(() => (app.lastFrame() ?? '').includes(t('zh', 'wl_title')));
    const zh = app.lastFrame() ?? '';
    app.stdin.write('L');
    await until(() => app.lastFrame() !== zh);
    expect(loadConfig().lang).toBe('en');
    app.unmount();
  });

  it('Esc on the welcome screen changes nothing on disk but never shows it again', async () => {
    const proj = tempDir('proj-');
    const app = render(<App cfg={cfgEn} lang="en" initial={newState()} daily={0} pollMs={30} setupHint cwd={proj} />);
    await press(app, '\x1b', 'cowait install --project');
    await until(() => loadState().onboarded);
    expect(fs.existsSync(path.join(proj, '.claude'))).toBe(false);
    expect(loadState().onboarded).toBe(true);
    // Still not hooked up: the review tab explains how, and i does it.
    expect(app.lastFrame()).toContain('cowait install --project');
    await sleep(50); // the review tab's keys attach a beat after it is drawn (pitfall 17)
    app.stdin.write('i');
    await until(() => fs.existsSync(path.join(proj, '.claude', 'settings.local.json')));
    expect(fs.existsSync(path.join(proj, '.claude', 'settings.local.json'))).toBe(true);
    app.unmount();
  });

  for (const [cols, rows] of [
    [60, 26],
    [80, 24],
  ] as const)
    for (const lang of ['en', 'zh'] as const)
      it(`the welcome screen shows every choice at ${cols}×${rows} (${lang})`, async () => {
        const proj = tempDir('proj-');
        for (const hooked of [false, true]) {
          const app = renderSized(<App cfg={{ ...cfgEn, lang }} lang={lang} initial={newState()} daily={0} pollMs={30} setupHint={!hooked} cwd={proj} />, cols, rows);
          await until(() => app.lastFrame().includes(t(lang, 'wl_title')));
          const f = app.lastFrame();
          for (const k of hooked ? ['Enter', 'd', 'L'] : ['Enter', 'g', 'd', 'Esc', 'L']) expect(f, `${k} (hooked: ${hooked}):\n${f}`).toMatch(new RegExp(`^ ${k} `, 'm'));
          expect(f).toContain(t(lang, 'wl_lang'));
          expect(widest(f)).toBeLessThanOrEqual(cols);
          app.unmount();
        }
      });

  it('run through npx, the welcome screen offers the demo and an install, and hooks up nothing', async () => {
    const proj = tempDir('proj-');
    let demo = 0;
    const app = renderSized(<App cfg={cfgEn} lang="en" initial={newState()} daily={0} pollMs={30} setupHint trial onDemo={() => demo++} cwd={proj} />, 60, 26);
    await until(() => app.lastFrame().includes('Welcome to Cowait'));
    expect(app.lastFrame()).toContain('npm install -g cowait-cli');
    expect(app.lastFrame()).not.toContain('Hook up');
    app.stdin.write('g');
    await until(() => app.lastFrame().includes('install it to hook up'));
    expect(app.lastFrame()).toContain('install it to hook up');
    app.stdin.write('\r');
    await until(() => demo > 0);
    expect(demo).toBe(1);
    expect(fs.existsSync(path.join(proj, '.claude'))).toBe(false);
    app.unmount();
  });

  it('Pip greets you where there is room, and gives the space to the text where there is not', async () => {
    const pixels = /[▀▄]{4}/;
    for (const [cols, pip] of [
      [60, true],
      [44, false],
    ] as const) {
      const app = renderSized(<App cfg={cfgEn} lang="en" initial={newState()} daily={0} pollMs={30} setupHint cwd={tempDir('proj-')} />, cols, 30);
      await until(() => app.lastFrame().includes('Hook up this project'));
      if (pip) expect(app.lastFrame()).toMatch(pixels);
      else expect(app.lastFrame()).not.toMatch(pixels);
      expect(widest(app.lastFrame())).toBeLessThanOrEqual(cols);
      app.unmount();
    }
  });

  /** Run with the home folder (and Claude Code's user settings) in a scratch folder. */
  const withHome = async (fn: (fake: string) => Promise<void>) => {
    const fake = tempDir('home-');
    const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR };
    process.env.HOME = process.env.USERPROFILE = fake;
    process.env.CLAUDE_CONFIG_DIR = path.join(fake, '.claude');
    try {
      await fn(fake);
    } finally {
      for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  };

  it('opened in the home folder, Enter explains instead of hooking up a folder no project reads', () =>
    withHome(async (fake) => {
      const app = render(<App cfg={cfgEn} lang="en" initial={newState()} daily={0} pollMs={30} setupHint cwd={fake} />);
      await until(() => (app.lastFrame() ?? '').includes('Welcome to Cowait'));
      expect(app.lastFrame()).not.toContain('Hook up this project');
      expect(app.lastFrame()).toContain('home folder');
      app.stdin.write('\r');
      await until(() => (app.lastFrame() ?? '').includes('project folder'));
      await sleep(100);
      expect(fs.existsSync(path.join(fake, '.claude', 'settings.local.json'))).toBe(false);
      expect(fs.existsSync(path.join(fake, '.claude', 'settings.json'))).toBe(false);
      expect(app.lastFrame()).toContain('Welcome to Cowait');
      // g still hooks up every project.
      app.stdin.write('g');
      const user = path.join(fake, '.claude', 'settings.json');
      await until(() => fs.existsSync(user));
      expect(Object.keys(JSON.parse(fs.readFileSync(user, 'utf8')).hooks)).toContain('PostToolUse');
      app.unmount();
    }));

  it('opened in the home folder, the welcome screen still shows every choice at 60×26 and 80×24', () =>
    withHome(async (fake) => {
      for (const lang of ['en', 'zh'] as const)
        for (const [cols, rows] of [
          [60, 26],
          [80, 24],
        ] as const) {
          const app = renderSized(<App cfg={{ ...cfgEn, lang }} lang={lang} initial={newState()} daily={0} pollMs={30} setupHint cwd={fake} />, cols, rows);
          await until(() => app.lastFrame().includes(t(lang, 'wl_title')));
          const f = app.lastFrame();
          for (const k of ['g', 'd', 'Esc', 'L']) expect(f, `${lang} ${cols}×${rows} ${k}:\n${f}`).toMatch(new RegExp(`^ ${k} `, 'm'));
          expect(f).not.toMatch(/^ Enter /m);
          expect(widest(f)).toBeLessThanOrEqual(cols);
          app.unmount();
        }
    }));

  it('i in the home folder explains instead of writing settings.local.json there', () =>
    withHome(async (fake) => {
      const app = render(<App cfg={cfgEn} lang="en" initial={ready()} daily={0} pollMs={30} setupHint cwd={fake} />);
      await until(() => (app.lastFrame() ?? '').includes('not hooked into Claude Code yet'));
      expect(app.lastFrame()).not.toContain('Press i to hook up this project');
      app.stdin.write('i');
      await until(() => (app.lastFrame() ?? '').includes('project folder'));
      await sleep(100);
      expect(fs.existsSync(path.join(fake, '.claude', 'settings.local.json'))).toBe(false);
      expect(app.lastFrame()).toContain('project folder');
      app.unmount();
    }));

  it('with several coding agents here, a chooses which one Enter hooks up, and says what is left to do', () =>
    withHome(async () => {
      const proj = tempDir('proj-');
      const app = renderSized(<App cfg={cfgEn} lang="en" initial={newState()} daily={0} pollMs={30} setupHint tools={['claude', 'codex']} cwd={proj} />, 60, 26);
      await until(() => app.lastFrame().includes('hook into Claude Code'));
      expect(app.lastFrame()).toMatch(/^ a +Hook up Codex instead/m);
      expect(widest(app.lastFrame())).toBeLessThanOrEqual(60);
      app.stdin.write('a');
      await until(() => app.lastFrame().includes('hook into Codex'));
      expect(app.lastFrame()).toContain('.codex/hooks.json');
      expect(app.lastFrame()).toContain('Waiting for Codex');
      app.stdin.write('\r');
      await until(() => fs.existsSync(path.join(proj, '.codex', 'hooks.json')));
      expect(fs.existsSync(path.join(proj, '.claude'))).toBe(false);
      await until(() => app.lastFrame().includes('/hooks'));
      app.unmount();
    }));

  it('the home folder and a drive root are not project folders', () =>
    withHome(async (fake) => {
      expect(projectFolder(fake)).toBe(false);
      expect(projectFolder(fake + path.sep)).toBe(false);
      expect(projectFolder(path.parse(fake).root)).toBe(false);
      expect(projectFolder(path.join(fake, 'code', 'app'))).toBe(true);
    }));

  it('q closes the welcome screen like Esc, without hooking anything up', async () => {
    const proj = tempDir('proj-');
    const app = render(<App cfg={cfgEn} lang="en" initial={newState()} daily={0} pollMs={30} setupHint cwd={proj} />);
    await until(() => (app.lastFrame() ?? '').includes('Welcome to Cowait'));
    app.stdin.write('q');
    await until(() => loadState().onboarded);
    expect(loadState().onboarded).toBe(true);
    await until(() => !(app.lastFrame() ?? '').includes('Welcome to Cowait'));
    expect(app.lastFrame()).toContain('cowait install --project');
    expect(fs.existsSync(path.join(proj, '.claude'))).toBe(false);
    app.unmount();
  });

  it('tells a new user how to hook Cowait up until the first event arrives', async () => {
    const app = render(<App cfg={cfgEn} lang="en" initial={ready()} daily={0} pollMs={30} setupHint />);
    await sleep(60);
    expect(app.lastFrame()).toContain('cowait install --project');
    emit({ t: Date.now(), k: 'prompt', sid: 's', cwd: '/proj' });
    await sleep(120);
    expect(app.lastFrame()).not.toContain('cowait install --project');
    app.unmount();
  });

  it("shows last week's recap once, on the first open of a week", async () => {
    const s = ready();
    const lastMonday = new Date(weekKey(Date.now()) + 'T12:00:00');
    lastMonday.setDate(lastMonday.getDate() - 7);
    s.days[localDay(lastMonday.getTime())] = { ...emptyDayFor(), turns: 6, files: 10, reviewed: 8, flagged: 1, xp: 120 };
    const app = render(<App cfg={cfgEn} lang="en" initial={s} daily={0} pollMs={30} />);
    await sleep(60);
    const f = app.lastFrame()!;
    expect(f).toContain('Last week');
    expect(f).toContain('Claude worked 6 turns and changed 10 files');
    expect(f).toContain('You actually read 9 of them (90%)');
    app.stdin.write('x');
    await sleep(60);
    expect(app.lastFrame()).not.toContain('Last week');
    expect(loadState().lastRecap).toBe(weekKey(Date.now()));
    app.unmount();
  });

  it('the recap talks about last week, and only claims learning that happened', async () => {
    const lastMonday = new Date(weekKey(Date.now()) + 'T12:00:00');
    lastMonday.setDate(lastMonday.getDate() - 7);
    // A week of chat-only turns, no flashcards.
    const quiet = ready();
    quiet.days[localDay(lastMonday.getTime())] = { ...emptyDayFor(), turns: 3, xp: 10 };
    let app = render(<App cfg={cfgEn} lang="en" initial={quiet} daily={0} pollMs={30} />);
    await until(() => (app.lastFrame() ?? '').includes('Last week'));
    expect(app.lastFrame()).not.toContain('kept learning');
    expect(app.lastFrame()).not.toContain('this week');
    app.unmount();
    // Most changes unread.
    home = tempHome();
    const lax = ready();
    lax.days[localDay(lastMonday.getTime())] = { ...emptyDayFor(), turns: 4, files: 10, reviewed: 1, xp: 10 };
    app = render(<App cfg={cfgEn} lang="en" initial={lax} daily={0} pollMs={30} />);
    await until(() => (app.lastFrame() ?? '').includes('Last week'));
    expect(app.lastFrame()).toContain('Most changes went unread last week');
    app.unmount();
  });
});

function emptyDayFor() {
  return { turns: 0, files: 0, reviewed: 0, flagged: 0, skimmed: 0, skipped: 0, notes: 0, learned: 0, puzzle: 0, practice: 0, sprints: 0, floors: 0, wins: 0, fullTurns: 0, xp: 0 };
}

describe('untrusted text', () => {
  it('draws escape sequences left in an old log as ␛: a file Claude wrote cannot set your clipboard', async () => {
    const app = render(<App cfg={cfgEn} lang="en" initial={ready()} daily={0} pollMs={30} />);
    const t = Date.now();
    const osc52 = '\x1b]52;c;ZWNobyBwd25lZAo=\x07';
    // Written by an older hook, which kept these bytes as they were.
    emit({ t, k: 'prompt', sid: 's', cwd: '/proj', p: `Tidy up${osc52}` });
    emit(editEv(t + 1, `/proj/src/evil${osc52}.ts`, 'a', `b${osc52}\x1b]8;;https://x.example\x1b\\link\x9b2J`));
    await until(() => (app.lastFrame() ?? '').includes('link'));
    const f = app.lastFrame()!;
    expect(f).not.toMatch(/\x1b\]|\x07|\x9b/);
    expect(f).toContain('Tidy up␛');
    expect(f).toContain('evil␛.ts');
    expect(f).toContain('b␛␛link2J');
    app.unmount();
  });
});

describe('large changes', () => {
  it('says what part of a large change is not shown, and the header counts all of it', async () => {
    const app = render(<App cfg={cfgEn} lang="en" initial={ready()} daily={0} pollMs={30} />);
    const t = Date.now();
    emit({ t, k: 'prompt', sid: 's', cwd: '/proj', p: 'Rewrite the parser' });
    const lines = Array.from({ length: 3 }, (_, i) => `+line ${i}`);
    emit({ t: t + 1, k: 'tool', sid: 's', cwd: '/proj', tool: 'Write', edit: { file: '/proj/big.ts', kind: 'write', patch: [{ oldStart: 1, newStart: 1, lines }], clip: { add: 997, del: 0 } } });
    await until(() => (app.lastFrame() ?? '').includes('big.ts'));
    const f = app.lastFrame()!;
    expect(f).toContain('+1000 -0');
    expect(f).toContain('997 more lines not shown (o opens the file)');
    app.unmount();
  });
});

describe('notes to Claude', () => {
  it('a note goes to whoever it was for when the line opened, even if another session starts meanwhile', async () => {
    const app = render(<App cfg={cfgEn} lang="en" initial={ready()} daily={0} pollMs={30} />);
    const t = Date.now();
    emit({ t, k: 'prompt', sid: 'shop', cwd: '/work/shop' });
    await until(() => app.lastFrame()!.includes('working'));
    app.stdin.write('m');
    await until(() => app.lastFrame()!.includes('Note to Claude'));
    app.stdin.write('u');
    emit({ t: t + 5000, k: 'prompt', sid: 'blog', cwd: '/work/blog' }); // the other project is the busier one now
    await sleep(150);
    for (const ch of 'se pnpm') app.stdin.write(ch);
    app.stdin.write('\r');
    await sleep(60);
    expect(pendingNotes()[0]).toMatchObject({ text: 'use pnpm', cwd: '/work/shop', sid: 'shop' });
    app.unmount();
  });

  it('m sends a free-form note to the project Claude is working in, and confirms delivery', async () => {
    const app = render(<App cfg={cfgEn} lang="en" initial={ready()} daily={0} pollMs={30} />);
    const t = Date.now();
    emit({ t, k: 'prompt', sid: 's', cwd: '/proj' });
    emit(editEv(t + 1, '/proj/a.ts', 'a', 'b'));
    await sleep(120);

    app.stdin.write('m');
    await sleep(40);
    expect(app.lastFrame()).toContain('Note to Claude');
    // Keys belong to the note now: "y" must not approve the card underneath.
    for (const ch of 'yes, use pnpm') app.stdin.write(ch);
    app.stdin.write('\r');
    await sleep(60);
    const [note] = pendingNotes();
    expect(note).toMatchObject({ text: 'yes, use pnpm', cwd: '/proj' });
    expect(note.file).toBeUndefined();
    expect(loadState().review[0].status).toBe('new');
    expect(app.lastFrame()).toContain('✎1');

    emit({ t: t + 2, k: 'delivered', sid: 's', ids: [note.id] });
    await sleep(100);
    expect(app.lastFrame()).toContain('Claude got your note');
    expect(app.lastFrame()).not.toContain('✎1');
    app.unmount();
  });

  it('a note on a finished session’s change says it goes with your next message, even while another tab works', async () => {
    const app = render(<App cfg={cfgEn} lang="en" initial={ready()} daily={0} pollMs={30} />);
    const t = Date.now();
    emit({ t, k: 'prompt', sid: 'a', cwd: '/proj' });
    emit(editEv(t + 1, '/proj/a.ts', 'a', 'b', '/proj', 'a'));
    emit({ t: t + 2, k: 'stop', sid: 'a', cwd: '/proj' });
    // A second Claude tab in the same project is still working: the note waits for tab a anyway.
    emit({ t: t + 3, k: 'prompt', sid: 'b', cwd: '/proj' });
    await until(() => (app.lastFrame() ?? '').includes('Claude is working'));
    app.stdin.write('x'); // close the "finished" alert
    await until(() => !(app.lastFrame() ?? '').includes('Claude finished'));
    await sleep(1000); // read the change (a note on an unread one gets a different message), and let Review's keys come back
    await press(app, 'n', 'Tell Claude');
    await typeKeys(app, 'keep the old name');
    app.stdin.write('\r');
    await until(() => pendingNotes().length > 0);
    expect(pendingNotes()[0]).toMatchObject({ sid: 'a', text: 'keep the old name' });
    await until(() => (app.lastFrame() ?? '').includes('Noted'));
    expect(app.lastFrame()).toContain('goes along with your next message');
    app.unmount();
  });

  it('with relay off, n flags the file but queues nothing for Claude, and says so', async () => {
    const app = render(<App cfg={{ ...cfgEn, feedback: false }} lang="en" initial={ready()} daily={0} pollMs={30} />);
    emit(editEv(Date.now(), '/proj/a.ts', 'a', 'b'));
    await until(() => (app.lastFrame() ?? '').includes('a.ts'));
    await sleep(1000); // read it: a note on an unread change is not a review
    app.stdin.write('n');
    await sleep(40);
    app.stdin.write('wrong approach');
    await sleep(40);
    app.stdin.write('\r');
    await until(() => loadState().totals.flagged === 1);
    expect(loadState().review[0]).toMatchObject({ status: 'flag', note: 'wrong approach' });
    expect(pendingNotes()).toEqual([]);
    await until(() => (app.lastFrame() ?? '').includes('Flagged'));
    const f = app.lastFrame()!;
    expect(f).not.toContain('Claude sees it');
    expect(f).toContain('not sent');
    expect(f).not.toContain('✎1');
    app.unmount();
  });

  it('Esc closes the note box without sending anything', async () => {
    const app = render(<App cfg={cfgEn} lang="en" initial={ready()} daily={0} pollMs={30} />);
    await sleep(60);
    app.stdin.write('m');
    await sleep(40);
    app.stdin.write('never mind');
    await sleep(30);
    app.stdin.write('\x1b');
    await sleep(80);
    expect(pendingNotes()).toEqual([]);
    expect(app.lastFrame()).not.toContain('Note to Claude');
    app.unmount();
  });
});

describe('reviewing', () => {
  it('a binary file a command made says its contents are not shown, without "+0 -0"', async () => {
    const app = render(<App cfg={cfgEn} lang="en" initial={ready()} daily={0} pollMs={30} />);
    const t = Date.now();
    emit({ t, k: 'prompt', sid: 's', cwd: '/proj' });
    emit({ t: t + 1, k: 'tool', sid: 's', cwd: '/proj', tool: 'PowerShell', edits: [{ file: '/proj/assets/icon.bin', kind: 'shell', created: true, noText: 'binary' }] });
    await until(() => (app.lastFrame() ?? '').includes('binary file'));
    const f = app.lastFrame()!;
    expect(f).toContain('assets/icon.bin');
    expect(f).toContain('binary file: contents not shown');
    expect(f).not.toContain('+0 -0');
    app.unmount();
  });

  it('folds edits to one file in a turn into one entry, and a too-quick approval earns nothing', async () => {
    const app = render(<App cfg={cfgEn} lang="en" initial={ready()} daily={0} pollMs={30} />);
    const t = Date.now();
    emit({ t, k: 'prompt', sid: 's', cwd: '/proj' });
    emit(editEv(t + 1, '/proj/a.ts', 'one', 'ONE'));
    emit(editEv(t + 2, '/proj/a.ts', 'two', 'TWO'));
    emit(editEv(t + 3, '/proj/b.ts', 'x', 'y'));
    await sleep(120);
    let f = app.lastFrame()!;
    expect(f).toContain('Review 2');
    expect(f).toContain('2 edits');
    expect(f).toContain('+ ONE');
    expect(f).toContain('+ TWO');

    app.stdin.write('y'); // a fraction of a second after it appeared
    await sleep(60);
    expect(app.lastFrame()).toContain('not read yet');
    expect(loadState().energy).toBe(10);
    expect(loadState().totals).toMatchObject({ reviewed: 0, skimmed: 1 });

    // The finished-turn alert says what is still waiting, and Enter goes there.
    emit({ t: t + 9000, k: 'stop', sid: 's', cwd: '/proj' });
    await sleep(120);
    f = app.lastFrame()!;
    expect(f).toContain('2 files changed');
    expect(f).toContain('1 to review');
    expect(f).toContain('Enter review');
    app.unmount();
  });

  it('Y approves a whole turn, counting only the files you actually read', async () => {
    const app = render(<App cfg={cfgEn} lang="en" initial={ready()} daily={0} pollMs={30} />);
    const t = Date.now();
    emit({ t, k: 'prompt', sid: 's', cwd: '/proj', p: 'Three files' });
    emit(editEv(t + 1, '/proj/a.ts', 'a', 'b'));
    emit(editEv(t + 2, '/proj/b.ts', 'a', 'b'));
    emit(editEv(t + 3, '/proj/c.ts', 'a', 'b'));
    await sleep(900); // a.ts is on screen and gets read
    app.stdin.write('Y');
    await sleep(60);
    expect(app.lastFrame()).toContain('1 read +1⚡, 2 unread');
    expect(loadState().totals).toMatchObject({ reviewed: 1, skimmed: 2 });
    expect(app.lastFrame()).toContain('All caught up');
    app.unmount();
  });

  it('a whole turn read file by file counts as a full turn', async () => {
    const app = render(<App cfg={cfgEn} lang="en" initial={ready()} daily={0} pollMs={30} />);
    const t = Date.now();
    emit({ t, k: 'prompt', sid: 's', cwd: '/proj' });
    emit(editEv(t + 1, '/proj/a.ts', 'a', 'b'));
    emit(editEv(t + 2, '/proj/b.ts', 'a', 'b'));
    await sleep(900);
    app.stdin.write('y');
    await sleep(900);
    app.stdin.write('y');
    await sleep(60);
    // Files that have not arrived yet cannot have been read: it counts once the turn is over.
    expect(loadState().days[localDay(Date.now())].fullTurns).toBe(0);
    emit({ t: t + 3000, k: 'stop', sid: 's', cwd: '/proj' });
    await until(() => loadState().days[localDay(Date.now())].fullTurns === 1, 6000); // saved within 3 s
    expect(loadState().days[localDay(Date.now())].fullTurns).toBe(1);
    expect(loadState().achievements.full_turn).toBeGreaterThan(0);
    app.unmount();
  }, 12000);

  it('Enter on the "finished" alert opens that turn', async () => {
    const app = render(<App cfg={cfgEn} lang="en" initial={ready()} daily={0} pollMs={30} />);
    const t = Date.now();
    emit({ t, k: 'prompt', sid: 's', cwd: '/proj', p: 'First turn' });
    emit(editEv(t + 1, '/proj/old.ts', 'a', 'b'));
    emit({ t: t + 2, k: 'stop', sid: 's', cwd: '/proj' });
    await sleep(100);
    app.stdin.write('x');
    emit({ t: t + 3, k: 'prompt', sid: 's', cwd: '/proj', p: 'Second turn' });
    emit(editEv(t + 4, '/proj/new.ts', 'a', 'b'));
    await sleep(100);
    app.stdin.write('l'); // look at the older turn meanwhile
    await sleep(40);
    expect(app.lastFrame()).toContain('First turn');
    emit({ t: Date.now(), k: 'stop', sid: 's', cwd: '/proj' });
    await sleep(100);
    app.stdin.write('\r');
    await sleep(60);
    const f = app.lastFrame()!;
    expect(f).toContain('Second turn');
    expect(f).toContain('new.ts');
    app.unmount();
  });

  it('a key right after closing an alert or help is not swallowed', async () => {
    const app = render(<App cfg={cfgEn} lang="en" initial={ready()} daily={0} pollMs={30} />);
    const t = Date.now();
    emit({ t, k: 'prompt', sid: 's', cwd: '/proj', p: 'A turn' });
    emit(editEv(t + 1, '/proj/a.ts', 'a', 'b'));
    emit({ t: t + 2, k: 'stop', sid: 's', cwd: '/proj' });
    await until(() => (app.lastFrame() ?? '').includes('Claude finished'));
    await sleep(20);
    // Tab arrives before the panel has re-rendered without the alert.
    app.stdin.write('x');
    await sleep(1);
    app.stdin.write('\t');
    await until(() => (app.lastFrame() ?? '').includes('Stack Puzzle'));
    expect(app.lastFrame()).toContain('Stack Puzzle');
    await press(app, '?', 'Two currencies');
    app.stdin.write('x');
    await sleep(1);
    app.stdin.write('\t');
    await until(() => (app.lastFrame() ?? '').includes('Q:'));
    expect(app.lastFrame()).toContain('Q:');
    app.unmount();
  });

  it('a turn that changed one file says "1 file", not "1 files"', async () => {
    const app = render(<App cfg={cfgEn} lang="en" initial={ready()} daily={0} pollMs={30} />);
    const t = Date.now();
    emit({ t, k: 'prompt', sid: 's', cwd: '/proj', p: 'One file' });
    emit(editEv(t + 1, '/proj/a.ts', 'a', 'b'));
    await until(() => (app.lastFrame() ?? '').includes('in progress'));
    expect(app.lastFrame()).toContain('in progress · 1 file');
    expect(app.lastFrame()).not.toContain('1 files');
    app.unmount();
  });

  it('S twice skips the whole backlog (honestly, as skipped), once does not', async () => {
    const app = render(<App cfg={cfgEn} lang="en" initial={ready()} daily={0} pollMs={30} />);
    const t = Date.now();
    emit(editEv(t, '/proj/a.ts', 'a', 'b'));
    emit(editEv(t + 1, '/proj/b.ts', 'a', 'b'));
    await sleep(120);
    app.stdin.write('S');
    await sleep(60);
    expect(app.lastFrame()).toContain('S again');
    expect(loadState().totals.skipped).toBe(0);
    app.stdin.write('S');
    await sleep(60);
    expect(loadState().totals).toMatchObject({ skipped: 2, reviewed: 0 });
    expect(app.lastFrame()).toContain('All caught up');
    app.unmount();
  });

  it('time spent reading a change still counts after a look at the help screen', async () => {
    const app = render(<App cfg={cfgEn} lang="en" initial={ready()} daily={0} pollMs={30} />);
    emit(editEv(Date.now(), '/proj/a.ts', 'a', 'b'));
    await until(() => (app.lastFrame() ?? '').includes('a.ts'));
    await sleep(1000); // read it
    await press(app, '?', 'press any key to close help');
    await press(app, 'x', 'y fine'); // close help: the review keys are back
    // Slow CI machines (macOS) took the y before Review listened again (pitfall 17): press waits.
    await press(app, 'y', '✓ +1⚡');
    expect(loadState().totals).toMatchObject({ reviewed: 1, skimmed: 0 });
    app.unmount();
  });

  it('a flashcard rated in a blink earns nothing', async () => {
    const app = render(<App cfg={cfgEn} lang="en" initial={ready()} daily={0} pollMs={30} />);
    await sleep(60);
    app.stdin.write('\t');
    app.stdin.write('\t'); // review → play → learn
    await sleep(60);
    expect(app.lastFrame()).toContain('Q:');
    app.stdin.write(' ');
    app.stdin.write('2');
    await sleep(60);
    expect(app.lastFrame()).toContain('too quick');
    expect(loadState().energy).toBe(10);
    expect(loadState().totals.learned).toBe(0);
    app.unmount();
  });

  it('the moment to think is counted from the flip, not from the question', async () => {
    const app = render(<App cfg={cfgEn} lang="en" initial={ready()} daily={0} pollMs={30} />);
    await sleep(60);
    await press(app, '\t', 'Friday Ship');
    await press(app, '\t', 'Q:');
    await sleep(1700); // a long look at the question…
    await press(app, ' ', 'A:');
    app.stdin.write('2'); // …then rated the instant the answer shows
    await until(() => (app.lastFrame() ?? '').includes('too quick'));
    expect(app.lastFrame()).toContain('too quick');
    expect(loadState().energy).toBe(10);
    app.unmount();
  }, 10_000);

  it('a card already rated today earns no ⚡ the second time ("again" cannot farm energy)', async () => {
    // The first card the Learn tab shows was rated "again" a minute ago, so it is due again now.
    const first = allDecks()[0].cards[0].id;
    const st = ready();
    st.srs[first] = { box: 0, due: Date.now() - 1000, seen: 1 };
    const app = render(<App cfg={cfgEn} lang="en" initial={st} daily={0} pollMs={30} />);
    await sleep(60);
    await press(app, '\t', 'Friday Ship');
    await press(app, '\t', 'Q:');
    await press(app, ' ', 'A:');
    await sleep(1600);
    app.stdin.write('1');
    await until(() => loadState().srs[first]?.seen === 2);
    expect(loadState().srs[first].seen).toBe(2);
    expect(loadState().energy).toBe(10);
    expect(loadState().totals.learned).toBe(0);
    await until(() => (app.lastFrame() ?? '').includes('already counted today'));
    expect(app.lastFrame()).toContain('already counted today');
    app.unmount();
  });
});

describe('games', () => {
  it("plays Friday Ship: a free shift a day, lines one at a time, a choice that moves the meters", async () => {
    const cfg = { ...cfgEn, motion: false };
    const app = render(<App cfg={cfg} lang="en" initial={ready()} daily={0} pollMs={30} />);
    await sleep(60);
    await press(app, '\t', 'Friday Ship');
    await press(app, '1', 'Enter start a new week');
    expect(app.lastFrame()).toContain("today's shift is free");
    await press(app, '\r', 'Welcome to Lighthouse');
    expect(app.lastFrame()).toContain('Lin');
    // The first shift of the day is free.
    expect(loadState().energy).toBe(10);
    expect(loadState().fridayFree).toBe(localDay(Date.now()));
    // No choosing before the scene has been read.
    app.stdin.write('1');
    await sleep(40);
    expect(loadState().friday!.today).toHaveLength(0);
    for (let i = 0; i < 4; i++) {
      app.stdin.write('\r');
      await sleep(30);
    }
    await until(() => (app.lastFrame() ?? '').includes('Read the codebase first'));
    expect(app.lastFrame()).toContain('Start shipping now');
    await press(app, '1', 'You chose: Read the codebase first');
    expect(app.lastFrame()).toContain('Code +1');
    expect(loadState().friday!.meters).toMatchObject({ q: 6, p: 4 });
    // Claude starting a new turn does not pull you out of a conversation.
    emit({ t: Date.now(), k: 'prompt', sid: 's', cwd: '/proj' });
    await sleep(120);
    expect(app.lastFrame()).toContain('You chose');
    // Esc goes back to the list with the week kept; the list says where you are.
    await press(app, '\x1b', 'Mon · day 1/5');
    expect(loadState().friday!.phase).toBe('react');
    app.unmount();
  });

  it("solves today's Stack Puzzle and offers a spoiler-free share line", async () => {
    const app = render(<App cfg={{ ...cfgEn, autoMode: false }} lang="en" initial={ready()} daily={0} pollMs={30} />);
    await sleep(60);
    await press(app, '\t', 'Stack Puzzle');
    await press(app, '3', "Enter start today's puzzle");
    await press(app, '\r', 'Goal');
    const run = loadState().puzzle as PuzzleRun;
    const path0 = solve(run.puzzle.start, run.puzzle.target, run.puzzle.buttons)!;
    expect(path0).toHaveLength(run.puzzle.par);
    await typeKeys(app, path0.map((i) => String(i + 1)).join(''), 40);
    await until(() => (app.lastFrame() ?? '').includes('Solved!'));
    const f = app.lastFrame()!;
    expect(f).toContain('Solved!');
    expect(f).toContain('★★★');
    expect(f).toMatch(/Share: Cowait Stack Puzzle #\d+ ★★★/);
    expect(loadState().days[localDay(Date.now())].puzzle).toBe(3);
    expect(loadState().achievements.puzzle_perfect).toBeGreaterThan(0);
    app.unmount();
  });

  it('a Code Sprint round owns the keyboard until it is done', async () => {
    const app = render(<App cfg={{ ...cfgEn, autoMode: false }} lang="en" initial={ready()} daily={0} pollMs={30} />);
    await sleep(60);
    await press(app, '\t', 'Stack Puzzle');
    await press(app, '4', 'Enter start a round');
    app.stdin.write('\r');
    await until(() => !!loadState().sprint);
    const lines: string[] = loadState().sprint.lines;
    expect(lines).toHaveLength(5);
    expect(loadState().energy).toBe(9);
    // Tab, q and ? are just keys while typing.
    app.stdin.write('q');
    await sleep(30);
    app.stdin.write('\b');
    await sleep(30);
    for (const line of lines) {
      for (const ch of line) app.stdin.write(ch);
      await sleep(40);
    }
    // Two hundred keys, each one a render: a slow CI runner needs more than the usual 3 s.
    await until(() => loadState().totals.sprints === 1, 10_000);
    const f = app.lastFrame()!;
    expect(f).toContain('WPM');
    expect(loadState().totals.sprints).toBe(1);
    expect(loadState().sprint).toBeNull();
    app.unmount();
  });

  it('Enter starts a Debug Dungeon run, as it starts every other game', async () => {
    const app = render(<App cfg={{ ...cfgEn, autoMode: false }} lang="en" initial={ready()} daily={0} pollMs={30} />);
    await sleep(60);
    await press(app, '\t', 'Stack Puzzle');
    await press(app, '2', 'gear shop');
    expect(app.lastFrame()).toContain('Enter new run');
    const before = loadState().energy;
    await press(app, '\r', 'Floor 1/6');
    expect(loadState().energy).toBe(before - 3);
    app.unmount();
  });

  it('a sloppy Code Sprint round says why it set no record', async () => {
    const app = render(<App cfg={{ ...cfgEn, autoMode: false }} lang="en" initial={ready()} daily={0} pollMs={30} />);
    await sleep(60);
    await press(app, '\t', 'Stack Puzzle');
    await press(app, '4', 'Enter start a round');
    app.stdin.write('\r');
    await until(() => !!loadState().sprint);
    const lines: string[] = loadState().sprint.lines;
    for (const line of lines) {
      // Ten wrong keys, each taken back: well under 90% accuracy.
      for (let i = 0; i < 10; i++) {
        app.stdin.write('#');
        await sleep(15);
        app.stdin.write('\b');
        await sleep(15);
      }
      for (const ch of line) app.stdin.write(ch);
      await sleep(40);
    }
    await until(() => loadState().totals.sprints === 1, 10_000);
    const f = app.lastFrame()!;
    expect(f).toContain('WPM');
    expect(f).toContain('Records need 90% accuracy');
    expect(f).not.toContain('best 0 WPM');
    app.unmount();
  });
});

describe('settings', () => {
  it('toggles a setting in the Me tab and saves it', async () => {
    const app = render(<App cfg={{ ...cfgEn, autoMode: false }} lang="en" initial={ready()} daily={0} pollMs={30} />);
    await sleep(60);
    await press(app, '\t', 'Stack Puzzle');
    await press(app, '\t', 'Q:');
    await press(app, '\t', 'Which phone');
    await press(app, '\t', "Today's quests");
    await press(app, 's', 'Settings');
    for (let i = 0; i < 2; i++) {
      app.stdin.write('\u001B[B'); // ↓ past the language to the bell
      await sleep(30);
    }
    app.stdin.write('\r');
    await until(() => loadConfig().bell);
    expect(loadConfig().bell).toBe(true);
    app.unmount();
  });

  const LABELS = ['set_style', 'set_lang', 'set_bell', 'set_auto', 'set_feedback', 'set_titles', 'set_motion', 'set_mouse', 'set_update'] as const;
  const openSettings = async (lang: 'en' | 'zh', cols: number, rows: number) => {
    const app = renderSized(<App cfg={{ ...cfgEn, lang, autoMode: false }} lang={lang} initial={ready()} daily={0} pollMs={30} />, cols, rows);
    await sleep(60);
    for (const shows of lang === 'en' ? ['Stack Puzzle', 'Q:', 'Which phone', "Today's quests"] : ['栈机谜题', '问：', '你的手机', '今日任务']) await press(app, '\t', shows);
    await press(app, 's', t(lang, 'set_title'));
    return app;
  };
  for (const lang of ['en', 'zh'] as const)
    it(`every setting's whole label fits beside its value in a 60-column pane (${lang})`, async () => {
      const app = await openSettings(lang, 60, 26);
      const f = app.lastFrame();
      const value = lang === 'en' ? '(on|off|English|take a break|follow along)' : '(开|关|中文|歇会儿|看改动)';
      for (const k of LABELS) expect(f, `${k}:\n${f}`).toMatch(new RegExp(`${t(lang, k).replace(/[()]/g, '\\$&')} +${value}\\s*$`, 'm'));
      expect(widest(f)).toBeLessThanOrEqual(60);
      app.unmount();
    });

  it('at 40 columns no label runs into its value', async () => {
    const app = await openSettings('en', 40, 20);
    const f = app.lastFrame();
    expect(f).not.toMatch(/\S(on|off)$/m);
    expect(widest(f)).toBeLessThanOrEqual(40);
    app.unmount();
  });
});

describe('o: the file in your editor', () => {
  const real = { ...editor };
  afterEach(() => Object.assign(editor, real));

  it('opens the file at the line that changed, and says where', async () => {
    const dir = tempDir('proj-');
    const file = path.join(dir, 'cart.js');
    fs.writeFileSync(file, 'x\n'.repeat(30));
    const opened: [string, number, string][] = [];
    editor.command = (f, line, setting) => {
      opened.push([f, line, setting]);
      return { exe: 'code', args: [], name: 'VS Code' };
    };
    editor.open = async (_c: EditorCommand) => 'ok';
    const app = render(<App cfg={{ ...cfgEn, editor: 'code -g {file}:{line}' }} lang="en" initial={ready()} daily={0} pollMs={30} />);
    emit({ t: Date.now(), k: 'tool', sid: 's', cwd: dir, tool: 'Edit', edit: { file, kind: 'edit', patch: [{ oldStart: 10, newStart: 10, lines: [' keep', '-old', '+new'] }] } });
    await until(() => (app.lastFrame() ?? '').includes('cart.js'));
    await sleep(50);
    app.stdin.write('o');
    await until(() => (app.lastFrame() ?? '').includes('Opened in VS Code'));
    expect(opened).toEqual([[file, 11, 'code -g {file}:{line}']]);
    expect(app.lastFrame()).toContain('Opened in VS Code at line 11');
    app.unmount();
  });

  it('says how to name an editor when none is found, and when the file is gone', async () => {
    const dir = tempDir('proj-');
    const file = path.join(dir, 'gone.js');
    editor.command = () => null;
    const app = render(<App cfg={cfgEn} lang="en" initial={ready()} daily={0} pollMs={30} />);
    emit(editEv(Date.now(), file, 'a', 'b', dir));
    await until(() => (app.lastFrame() ?? '').includes('gone.js'));
    await sleep(50);
    app.stdin.write('o');
    await until(() => (app.lastFrame() ?? '').includes('is gone'));
    expect(app.lastFrame()).toContain('is gone');
    fs.writeFileSync(file, 'b');
    app.stdin.write('o');
    await until(() => (app.lastFrame() ?? '').includes('No editor found'));
    expect(app.lastFrame()).toContain('cowait config editor');
    app.unmount();
  });
});

describe('auto mode and restarts', () => {
  it('a new Claude turn does not pull you out of a fight', async () => {
    const app = render(<App cfg={cfgEn} lang="en" initial={ready()} daily={0} pollMs={30} />);
    await sleep(60);
    await press(app, '\t', 'Stack Puzzle');
    await press(app, '2', 'gear shop');
    await press(app, 'n', 'Hand');
    emit({ t: Date.now(), k: 'prompt', sid: 's', cwd: '/proj' });
    await sleep(120);
    expect(app.lastFrame()).toContain('Hand');
    app.unmount();
  });

  it('catching up on old events after a restart does not ring or pop stale alerts', async () => {
    const t = Date.now();
    emit({ t: t - 120_000, k: 'prompt', sid: 's', cwd: '/proj' });
    emit({ t: t - 60_000, k: 'stop', sid: 's', cwd: '/proj' });
    const app = render(<App cfg={cfgEn} lang="en" initial={ready()} daily={0} pollMs={30} />);
    await sleep(120);
    expect(app.lastFrame()).not.toContain('Claude finished');
    emit({ t: Date.now(), k: 'prompt', sid: 's', cwd: '/proj' });
    emit({ t: Date.now() + 1, k: 'stop', sid: 's', cwd: '/proj' });
    await sleep(120);
    expect(app.lastFrame()).toContain('Claude finished');
    app.unmount();
  });

  it('opens on Review when Claude changed files while the panel was closed', async () => {
    // Someone who has used it before: with nothing waiting, auto mode would open the game list.
    const s = { ...ready(), totals: { ...ready().totals, turns: 5 } };
    const t = Date.now();
    emit({ t: t - 3_600_000, k: 'prompt', sid: 's', cwd: '/proj', p: 'Fix the login bug' });
    emit(editEv(t - 3_590_000, '/proj/login.ts', 'a', 'b'));
    emit({ t: t - 3_580_000, k: 'stop', sid: 's', cwd: '/proj' });
    const app = render(<App cfg={cfgEn} lang="en" initial={s} daily={0} pollMs={30} />);
    await until(() => (app.lastFrame() ?? '').includes('login.ts'));
    expect(app.lastFrame()).toContain('Fix the login bug');
    app.unmount();
  });

  it('catching up does not take you off a tab you picked', async () => {
    const s = { ...ready(), totals: { ...ready().totals, turns: 5 } };
    const app = render(<App cfg={cfgEn} lang="en" initial={s} daily={0} pollMs={30} />);
    await sleep(80);
    await press(app, '\t', 'Learn');
    const t = Date.now();
    emit({ t: t - 3_600_000, k: 'prompt', sid: 's', cwd: '/proj' });
    emit(editEv(t - 3_590_000, '/proj/late.ts', 'a', 'b'));
    await until(() => (app.lastFrame() ?? '').includes('Review 1'));
    await sleep(100);
    expect(app.lastFrame()).not.toContain('late.ts');
    app.unmount();
  });

  it('keeps what it folded from the log when the panel closes', async () => {
    const app = render(<App cfg={cfgEn} lang="en" initial={ready()} daily={0} pollMs={30} />);
    emit(editEv(Date.now(), '/proj/a.ts', 'a', 'b'));
    await sleep(100);
    app.unmount();
    await sleep(20);
    expect(loadState().review.map((c) => c.file)).toEqual(['/proj/a.ts']);
  });
});

describe('very narrow panes', () => {
  for (const cols of [31, 36])
    it(`below 40 columns asks for a wider pane instead of drawing lines that wrap (${cols})`, async () => {
      const app = renderSized(<App cfg={cfgEn} lang="en" initial={ready()} daily={0} pollMs={30} />, cols, 24);
      await sleep(80);
      const f = app.lastFrame();
      expect(f).toContain('40');
      expect(f).not.toContain('Review');
      expect(widest(f)).toBeLessThanOrEqual(cols);
      app.unmount();
    });

  for (const lang of ['en', 'zh'] as const)
    it(`at 40 columns all five tabs are in the header, even with changes waiting (${lang})`, async () => {
      const app = renderSized(<App cfg={{ ...cfgEn, lang }} lang={lang} initial={ready()} daily={0} pollMs={30} />, 40, 15);
      const t0 = Date.now();
      for (let i = 0; i < 12; i++) emit(editEv(t0 + i, `/proj/f${i}.ts`, 'a', 'b'));
      await until(() => app.lastFrame().includes(lang === 'en' ? 'Review 12' : '审阅 12'));
      const header = app.lastFrame().split('\n')[1];
      for (const tab of lang === 'en' ? ['Review 12', 'Play', 'Learn', 'Phone', 'Me'] : ['审阅 12', '游戏', '学习', '手机', '我']) expect(header).toContain(` ${tab} `);
      expect(widest(app.lastFrame())).toBeLessThanOrEqual(40);
      app.unmount();
    });
});

describe('narrow side panel (60 columns)', () => {
  for (const lang of ['en', 'zh'] as const) {
    it(`never draws past the edge (${lang}), and wraps long code lines instead of cutting them`, async () => {
      const cfg = { ...cfgEn, lang, autoMode: false };
      const app = renderSized(<App cfg={cfg} lang={lang} initial={newState()} daily={0} pollMs={30} setupHint cwd="/home/dev/shop-api" />, 60, 26);
      const screens: [string, string][] = [];
      const snap = async (name: string, keys = '', wait = 60) => {
        for (const k of keys) {
          app.stdin.write(k);
          await sleep(10);
        }
        await sleep(wait);
        screens.push([name, app.lastFrame()]);
      };
      await snap('welcome');
      await snap('welcome closed', '\x1b');
      const t = Date.now();
      const long = `const message = ${'"x" + '.repeat(16)}"TAIL_END";`;
      emit({ t, k: 'prompt', sid: 's', cwd: '/home/dev/shop-api', p: 'A rather long request that goes on and on about what to change in the orders route' });
      emit(editEv(t + 1, '/home/dev/shop-api/src/routes/orders.ts', 'const message = "";', long, '/home/dev/shop-api'));
      emit(editEv(t + 2, '/home/dev/shop-api/src/routes/very-long-file-name-for-testing.ts', 'a', 'b', '/home/dev/shop-api'));
      emit({ t: t + 3, k: 'prompt', sid: 's2', cwd: '/home/dev/web' });
      emit(editEv(t + 4, '/home/dev/web/src/App.tsx', 'a', 'b', '/home/dev/web', 's2'));
      await sleep(150);
      await snap('review');
      await snap('older turn', 'l');
      expect(screens.map(([, f]) => f).join('\n')).toContain('TAIL_END');
      await snap('typing a note', 'n');
      await snap('typing a note (text)', 'this should stay inside the panel');
      await snap('note cancelled', '\x1b');
      await snap('help', '?');
      await snap('help closed', 'x');
      await snap('free note', 'm');
      await snap('free note closed', '\x1b');
      await snap('game list', '\t');
      await snap('friday menu', '1');
      await snap('friday morning', '\r');
      await snap('friday card', '\r', 150);
      for (let i = 0; i < 8; i++) await snap(`friday line ${i}`, '\r\r', 20);
      await snap('friday choice', '1', 80);
      await snap('friday reaction', '\r', 80);
      await snap('dungeon', '\x1b2');
      await snap('shop', 's');
      await snap('battle', 'bn');
      await snap('puzzle', '\x1b3\r');
      await snap('sprint', '\x1b4\r');
      await snap('sprint typed', 'abc');
      await snap('learn', '\x1b\x1b\t');
      await snap('learn flipped', ' ');
      await snap('phone', '\t');
      await snap('phone steps', '\r', 300);
      await snap('me', '\t');
      await snap('settings', 's');
      await snap('achievements', '\x1bc');
      await snap('me again', '\x1b');
      emit({ t: t + 9000, k: 'stop', sid: 's', cwd: '/home/dev/shop-api' });
      await snap('alert', '', 150);
      for (const [name, frame] of screens) expect(widest(frame), `${name}:\n${frame}`).toBeLessThanOrEqual(60);
      app.unmount();
    }, 15_000); // it reads each change long enough to count
  }
});

describe('rewards that arrive together', () => {
  const r = (text: string, color = 'yellow') => ({ text, color, kind: 'reward' as const });
  it('show as one toast while they fit on two lines', () => {
    const { toast, taken } = mergeRewards(r('✓ Quest done +2⚡'), [r('🏆 Achievement "First Look" +3⚡'), r('★ Level 2', 'magenta')], 59);
    expect(taken).toBe(1);
    expect(toast.text).toBe('✓ Quest done +2⚡ · 🏆 Achievement "First Look" +3⚡');
  });
  it('one too long for two lines waits its turn; feedback is never merged', () => {
    const long = r('x '.repeat(60).trim());
    expect(mergeRewards(r('✓ Quest done +2⚡'), [long], 59).taken).toBe(0);
    expect(mergeRewards({ text: '✓ +1⚡', color: 'green', kind: 'feedback' }, [r('a')], 59).taken).toBe(0);
  });
});

describe('what is on the card is what y approves', () => {
  const shell = (t: number, added: string) => ({
    t, k: 'tool', sid: 's', cwd: '/proj', tool: 'Bash',
    edits: [{ file: '/proj/a.ts', kind: 'shell', base: 'abc', mtime: t, patch: [{ oldStart: 1, newStart: 1, lines: [' top', '+' + added] }] }],
  });

  it('a second command on the same file shows its own change, and the reading clock starts over', async () => {
    const now = Date.now();
    emit({ t: now - 5000, k: 'prompt', sid: 's', cwd: '/proj', p: 'go' });
    emit(shell(now - 4000, 'FIRST_line'));
    const app = render(<App cfg={{ ...cfgEn, autoMode: false }} lang="en" initial={ready()} daily={0} pollMs={30} />);
    await until(() => (app.lastFrame() ?? '').includes('FIRST_line'));
    await sleep(1200);
    emit(shell(now, 'SECOND_line'));
    await until(() => (app.lastFrame() ?? '').includes('SECOND_line'));
    expect(app.lastFrame()).toContain('SECOND_line');
    expect(app.lastFrame()).not.toContain('FIRST_line');
    app.unmount();
  });

  it('a note that cannot be written stays in the line, and the panel stays up', async () => {
    emit({ t: Date.now() - 5000, k: 'prompt', sid: 's', cwd: '/proj', p: 'go' });
    emit(shell(Date.now() - 4000, 'FIRST_line'));
    const app = render(<App cfg={{ ...cfgEn, autoMode: false }} lang="en" initial={ready()} daily={0} pollMs={30} />);
    await until(() => (app.lastFrame() ?? '').includes('FIRST_line'));
    await sleep(100);
    const folder = path.join(home, 'feedback');
    fs.rmSync(folder, { recursive: true, force: true });
    fs.writeFileSync(folder, 'in the way');
    await typeKeys(app, 'n');
    await sleep(60);
    await typeKeys(app, 'rename this');
    app.stdin.write('\r');
    await until(() => (app.lastFrame() ?? '').includes('Not saved'));
    expect(app.lastFrame()).toContain('Not saved');
    expect(app.lastFrame()).toContain('rename this');
    fs.rmSync(folder);
    app.stdin.write('\r');
    await until(() => pendingNotes().length === 1);
    expect(pendingNotes().map((n) => n.text)).toEqual(['rename this']);
    app.unmount();
  });

  it('a config.json with a slip in it keeps prompt titles off, and is not lost', () => {
    const file = path.join(home, 'config.json');
    fs.writeFileSync(file, '{ "promptTitles": false, }');
    expect(loadConfig().promptTitles).toBe(false);
    saveConfig({ ...loadConfig(), bell: false });
    expect(fs.readFileSync(file + '.broken', 'utf8')).toContain('"promptTitles": false, }');
    expect(loadConfig()).toMatchObject({ bell: false, promptTitles: false });
  });
});
