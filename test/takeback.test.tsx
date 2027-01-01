/** `x` and `u` on the review tab: taking a change back, on real files, in a narrow pane. */
import { beforeEach, describe, expect, it } from 'vitest';
import React from 'react';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { App } from '../src/ui/App.js';
import { newState, type State } from '../src/engine/state.js';
import { loadState } from '../src/engine/store.js';
import { DEFAULT_CONFIG } from '../src/config.js';
import { claimNotes, formatNotes, pendingNotes } from '../src/feedback.js';
import { shellEdits } from '../src/shelledits.js';
import { startDemo } from '../src/demo.js';
import { cardDiff } from '../src/engine/diff.js';
import { editor } from '../src/editor.js';
import { edited, tempHome } from './helpers.js';
import { clickOn, renderSized, widest } from './render.js';

let home = '';
let dir = '';
beforeEach(() => {
  home = tempHome();
  dir = fs.mkdtempSync(path.join(home, 'project-'));
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const at = (name: string) => path.join(dir, name);
const read = (name: string) => fs.readFileSync(at(name), 'utf8');
const log = (e: object) => fs.appendFileSync(path.join(home, 'events.jsonl'), JSON.stringify(e) + '\n');
/** Claude changes a file (or, from null, creates it) and the hook logs it. */
const claude = (name: string, before: string | null, after: string) => {
  fs.writeFileSync(at(name), after);
  log(edited(dir, name, before, after));
};
/** Your commits, that is: from long ago, or a command that runs next would seem to have made them (headBefore in shelledits.ts). */
const git = (...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'core.autocrlf=false', ...args], { cwd: dir, stdio: 'pipe', env: { ...process.env, GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' } });
/** What the project's last commit has. */
const commit = (files: Record<string, string>) => {
  if (!fs.existsSync(at('.git'))) {
    git('init', '-q');
    git('config', 'core.autocrlf', 'false');
  }
  for (const [name, body] of Object.entries(files)) fs.writeFileSync(at(name), body);
  git('add', '-A');
  git('commit', '-qm', 'x');
};
/** A command of Claude's writes these, and the hook logs what git makes of it. */
const command = (files: Record<string, string>) => {
  for (const [name, body] of Object.entries(files)) fs.writeFileSync(at(name), body);
  log({ t: Date.now(), k: 'tool', sid: 's', cwd: dir, tool: 'Bash', edits: shellEdits(dir, 60_000, Date.now(), 'node gen.js', 20_000) ?? [] });
};
const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i + 1}\n`).join('');
const ready = (): State => ({ ...newState(), onboarded: true, tips: ['review', 'game', 'learn', 'me'] });

type Panel = ReturnType<typeof renderSized>;
const open = (cfg = {}, cols = 60, rows = 26, initial = ready()) => renderSized(<App cfg={{ ...DEFAULT_CONFIG, style: 'review' as const, bell: false, autoMode: false, lang: 'en', ...cfg }} lang="en" initial={initial} daily={0} pollMs={30} />, cols, rows);
const shows = async (app: Panel, text: string) => {
  const end = Date.now() + 4000;
  while (!app.lastFrame().includes(text) && Date.now() < end) await sleep(15);
  expect(app.lastFrame()).toContain(text);
  await sleep(60); // the new screen's keys attach after it is drawn
};
/** Press a key, once more if a slow machine lost it, and wait for what it shows. */
const press = async (app: Panel, key: string, text: string) => {
  const before = app.lastFrame();
  app.stdin.write(key);
  for (let i = 0; i < 60 && !app.lastFrame().includes(text); i++) await sleep(20);
  if (!app.lastFrame().includes(text) && app.lastFrame() === before) app.stdin.write(key);
  await shows(app, text);
};
const type = async (app: Panel, text: string) => {
  app.stdin.write(text);
  await shows(app, text);
};

describe('taking a change back', () => {
  it('x, a reason, Enter: the file is as it was, Claude is told why, and u brings it all back', async () => {
    const [before, after] = ['a\n\tb\nc\n', 'a\n\tB\nc\n'];
    log({ t: Date.now(), k: 'prompt', sid: 's', cwd: dir });
    claude('a.go', before, after);
    const app = open();
    await shows(app, 'a.go');
    await sleep(900); // read it
    await press(app, 'x', 'Undo it. Why?');
    await type(app, 'keep it lower case');
    await press(app, '\r', 'Undone +2⚡');
    expect(read('a.go')).toBe(before);
    expect(loadState().review[0]).toMatchObject({ status: 'flag', undone: true, note: 'keep it lower case' });
    expect(loadState().totals.flagged).toBe(1);
    const [note] = pendingNotes();
    expect(formatNotes([note]).split('\n').at(-1)).toBe(
      '- a.go: the user undid your changes to this file. Nothing else in the file was touched. It is not as you last read it, and they do not want those changes made again unless they ask for it. Their reason: "keep it lower case"',
    );

    await press(app, 'u', 'Back as it was');
    expect(read('a.go')).toBe(after);
    expect(pendingNotes()).toEqual([]); // Claude never needs to hear of it
    const s = loadState();
    expect(s.review[0]).toMatchObject({ status: 'new', paid: true });
    expect(s.totals.flagged).toBe(0);
    const { energy, xp } = loadState();
    await sleep(900);
    await press(app, 'y', '✓ Approved'); // paid for once already
    expect(loadState()).toMatchObject({ energy, xp, totals: { reviewed: 1, flagged: 0 } });
  });

  it('one of several: the number on it takes it out, the others wait on', async () => {
    const before = lines(60);
    const after = before.replace('line 5\n', 'five\n').replace('line 30\n', 'thirty\n').replace('line 55\n', 'fifty-five\n');
    claude('a.ts', before, after);
    const app = open();
    await shows(app, 'a.ts');
    await sleep(1200);
    await press(app, 'x', 'Undo which change?');
    expect(app.lastFrame()).toMatch(/\[1\] @@ -2 \+2 @@/);
    expect(app.lastFrame()).toMatch(/\[2\] @@ -27 \+27 @@/);
    await press(app, '2', 'Undo it. Why?');
    await press(app, '\r', 'Undone, just that one');
    expect(read('a.ts')).toBe(after.replace('thirty\n', 'line 30\n'));
    expect(pendingNotes()[0].text).toContain('one of your changes to this file (line 30, `thirty`)');
    expect(app.lastFrame()).toContain('five');
    expect(app.lastFrame()).not.toContain('thirty');
    await press(app, 'y', '✓ +1⚡'); // as read as it was before
    expect(loadState().totals).toMatchObject({ cards: 1, reviewed: 1, flagged: 0, skimmed: 0 });
  });

  it('a change that came while you were choosing can be picked too', async () => {
    claude('a.ts', 'a\nb\nc\n', 'A\nb\nc\n');
    claude('a.ts', 'A\nb\nc\n', 'A\nB\nc\n');
    const app = open();
    await shows(app, 'edit 2');
    await press(app, 'x', '[2]');
    claude('a.ts', 'A\nB\nc\n', 'A\nB\nC\n');
    await shows(app, '[3]');
    await press(app, '3', 'Undo it. Why?');
    await press(app, '\r', 'Undone, just that one');
    expect(read('a.ts')).toBe('A\nB\nc\n');
  });

  it('nor is all of the file undone when the change you picked was replaced meanwhile', async () => {
    const v0 = lines(40);
    commit({ 'a.ts': v0 });
    const v1 = v0.replace('line 30\n', 'thirty\n');
    command({ 'a.ts': v1.replace('line 5\n', 'five\n') });
    const app = open();
    await shows(app, 'a.ts');
    await press(app, 'x', 'Undo which change?');
    await press(app, '1', 'Undo it. Why?');
    command({ 'a.ts': v1.replace('line 5\n', 'FIVE\n') });
    await shows(app, '+ FIVE');
    await press(app, '\r', 'changed that part again');
    expect(read('a.ts')).toBe(v1.replace('line 5\n', 'FIVE\n'));
    expect(app.lastFrame()).not.toContain('Why?');
    expect(pendingNotes()).toEqual([]);
  });

  it('nor is one that says the same in another place taken for it', async () => {
    const block = (name: string, on: boolean) => `[${name}]\na\nb\nc\nallow=${on}\nd\ne\nf\n`;
    const v = (dev: boolean, prod: boolean, end: string) => block('dev', dev) + block('prod', prod) + `end=${end}\n`;
    commit({ 'a.ini': v(false, false, '') });
    command({ 'a.ini': v(true, false, 'x') });
    const app = open();
    await shows(app, 'a.ini');
    await press(app, 'x', 'Undo which change?');
    await press(app, '1', 'Undo it. Why?');
    command({ 'a.ini': v(false, true, 'x') });
    await shows(app, '@@ -10 +10 @@');
    await press(app, '\r', 'changed that part again');
    expect(read('a.ini')).toBe(v(false, true, 'x'));
  });

  it('the change you picked is still the one when a command has changed another part', async () => {
    const v0 = lines(40);
    commit({ 'a.ts': v0 });
    const v1 = v0.replace('line 5\n', 'five\n').replace('line 30\n', 'thirty\n');
    command({ 'a.ts': v1 });
    const app = open();
    await shows(app, 'a.ts');
    await press(app, 'x', 'Undo which change?');
    await press(app, '2', 'Undo it. Why?');
    command({ 'a.ts': 'new\n' + v1 });
    await shows(app, '+ new');
    await press(app, '\r', 'changed this file again');
    await press(app, '\r', 'Undone, just that one');
    expect(read('a.ts')).toBe('new\n' + v0.replace('line 5\n', 'five\n'));
    expect(pendingNotes()[0].text).toContain('(line 31, `thirty`)');
  });

  it("what a command had changed when x wrote the file is still shown, but not the panel's own work", async () => {
    const v0 = lines(40);
    commit({ 'a.ts': v0 });
    claude('a.ts', v0, v0.replace('line 5\n', 'five\n').replace('line 20\n', 'twenty\n'));
    const app = open();
    await shows(app, 'a.ts');
    await press(app, 'x', 'Undo which');
    await press(app, '1', 'Undo it. Why?');
    await press(app, '\r', 'Undone, just that one');
    command({}); // it touched nothing: what is left is on the card already
    await sleep(200);
    expect(app.lastFrame()).not.toContain('edit 2');

    await press(app, 'x', 'Undo it. Why?');
    await press(app, '\r', 'Undone');
    command({ 'a.ts': read('a.ts').replace('line 35\n', 'by the command\n') }); // it was still running
    await shows(app, 'by the command');
    expect(app.lastFrame()).not.toContain('twenty');
  });

  it('while you say why, a click takes no other file there', async () => {
    claude('a.ts', 'a\n', 'A\n');
    claude('b.ts', 'b\n', 'B\n');
    const app = open({}, 80);
    await shows(app, 'a.ts');
    const on = /([ab])\.ts +edit/.exec(app.lastFrame())![1];
    await press(app, 'x', 'Undo it. Why?');
    await clickOn(app, on === 'a' ? 'b.ts' : 'a.ts');
    await sleep(100);
    expect(app.lastFrame()).toMatch(new RegExp(`${on}\\.ts +edit`));
    await press(app, '\r', 'Undone');
    expect([read('a.ts'), read('b.ts')]).toEqual(on === 'a' ? ['a\n', 'B\n'] : ['A\n', 'b\n']);
  });

  it('one that Claude has to undo leaves the rest of the file for you to look at', async () => {
    const before = lines(60);
    const after = before.replace('line 5\n', 'five\n').replace('line 30\n', 'thirty\n');
    claude('a.ts', before, after);
    fs.writeFileSync(at('a.ts'), after.replace('thirty\n', 'thirty, mine\n'));
    const app = open();
    await shows(app, 'a.ts');
    await press(app, 'x', 'Undo which');
    await press(app, '2', 'The file changed since');
    await press(app, '\r', 'the rest still waits');
    expect(pendingNotes()[0].text).toContain('undid one of your changes to this file (line 30, `thirty` when you made it). The panel could not take it out itself');
    expect(app.lastFrame()).toContain('five');
    expect(app.lastFrame()).not.toContain('+ thirty');
    expect(loadState().totals).toMatchObject({ reviewed: 0, flagged: 0 });
    await sleep(900);
    await press(app, 'y', '✓ +1⚡');
    expect(loadState().totals).toMatchObject({ reviewed: 1, flagged: 0 });
  });

  it('one part of what a command changed: your own edits in it go too, which it says before', async () => {
    const committed = `myjob=0\ntheme=light\n${lines(20)}server=old\n`;
    commit({ 'app.ini': committed });
    const mine = committed.replace('myjob=0', 'myjob=982'); // not committed
    command({ 'app.ini': mine.replace('light', 'dark').replace('old', 'new') });
    const app = open();
    await shows(app, 'app.ini');
    await press(app, 'x', 'Undo which');
    await press(app, '1', 'That part as committed: your edits go too');
    await press(app, '\r', 'Undone, just that one');
    expect(read('app.ini')).toBe(committed.replace('old', 'new'));
    // Not "one of your changes": the first line of it was the user's.
    expect(pendingNotes()[0].text).toContain('put one part of this file back to how the last commit has it (lines 1–2, from `myjob=982` on)');
    await press(app, 'u', 'Back as it was');
    expect(read('app.ini')).toContain('myjob=982\ntheme=dark\n');
  });

  it('a file that is not in git is not called new, and Claude is asked to keep what it held', async () => {
    commit({ 'a.ts': 'a\n' });
    fs.writeFileSync(at('personal.md'), 'my private notes\n');
    // As `sed -i` does it: a new file in the place of the old one.
    fs.writeFileSync(at('tmp'), 'my private notes\ngenerated\n');
    fs.renameSync(at('tmp'), at('personal.md'));
    command({});
    const app = open();
    await shows(app, 'personal.md  by a command · not in git');
    await press(app, 'x', "Can't tell what was there");
    await press(app, '\r', 'Noted');
    expect(read('personal.md')).toBe('my private notes\ngenerated\n');
    expect(pendingNotes()[0].text).toContain('The user wants what you wrote or changed gone, and what the file held before left as it is.');
    expect(pendingNotes()[0].text).not.toContain('new file');
  });

  it('one that Claude puts back in after you took it out waits for you again', async () => {
    const [v0, v1] = ['one=0\ntwo=0\nthree=0\n', 'one=1\ntwo=0\nthree=0\n'];
    commit({ 'a.ini': v0 });
    claude('a.ini', v0, v1);
    claude('a.ini', v1, v1.replace('three=0', 'three=1'));
    const app = open();
    await shows(app, 'a.ini  2 edits');
    await press(app, 'x', 'Undo which');
    await press(app, '2', 'Undo it. Why?');
    await press(app, '\r', 'Undone, just that one');
    expect(read('a.ini')).toBe(v1);
    await sleep(900);
    await press(app, 'y', 'All caught up');
    command({ 'a.ini': v1.replace('three=0', 'three=1') });
    await shows(app, 'three=1');
    expect(app.lastFrame()).toContain('Review 1');
    expect(app.lastFrame()).not.toContain('All caught up');
  });

  it('with relay off, one that cannot be undone here stays to be decided on', async () => {
    claude('a.ts', 'a\n', 'b\n');
    const app = open({ feedback: false }, 100);
    await shows(app, 'a.ts');
    await press(app, 'x', 'is not told');
    fs.writeFileSync(at('a.ts'), 'mine\n');
    await press(app, '\r', "Can't undo it here");
    expect(read('a.ts')).toBe('mine\n');
    expect(app.lastFrame()).not.toContain('Why?');
    expect(pendingNotes()).toEqual([]);
    await sleep(900);
    await press(app, 'y', '✓ +1⚡'); // it was waiting all along
    expect(loadState().totals).toMatchObject({ reviewed: 1, flagged: 0 });
  });

  it('the number can be clicked as well', async () => {
    const before = lines(60);
    claude('a.ts', before, before.replace('line 5\n', 'five\n').replace('line 30\n', 'thirty\n'));
    const app = open();
    await shows(app, 'a.ts');
    await press(app, 'x', 'Undo which');
    await clickOn(app, '[2]');
    await shows(app, 'Enter undo, tell Claude');
    await press(app, '\r', 'Undone, just that one');
    expect(read('a.ts')).toBe(before.replace('line 5\n', 'five\n'));
    // Told once, a second Enter does nothing more.
    expect(pendingNotes()).toHaveLength(1);
  });

  it('a block of several lines is named by all of its lines', async () => {
    const before = lines(60);
    claude('a.ts', before, before.replace('line 5\n', 'five\n').replace('line 30\nline 31\nline 32\n', 'thirty\n\nthirty-two\n'));
    const app = open();
    await shows(app, 'a.ts');
    await press(app, 'x', 'Undo which');
    await press(app, '2', 'Enter undo, tell Claude');
    await press(app, '\r', 'Undone, just that one');
    expect(pendingNotes()[0].text).toContain('(lines 30–32, from `thirty` on)');
  });

  it('Enter on several takes back the whole file', async () => {
    const before = lines(60);
    claude('a.ts', before, before.replace('line 5\n', 'five\n').replace('line 30\n', ''));
    const app = open();
    await shows(app, 'a.ts');
    await press(app, 'x', 'Undo which change?');
    await press(app, '\r', 'Undo it. Why?');
    await press(app, '\r', 'Undone');
    expect(read('a.ts')).toBe(before);
    expect(loadState().review[0].undone).toBe(true);
  });

  it('a new file: it says that Enter deletes it', async () => {
    claude('new.ts', null, 'one\n');
    const app = open();
    await shows(app, 'new.ts');
    await press(app, 'x', 'delete this new file');
    await press(app, '\r', 'Undone');
    expect(fs.existsSync(at('new.ts'))).toBe(false);
    expect(pendingNotes()[0].text).toContain('removed this file, which you had created');
    await press(app, 'u', 'Back as it was');
    expect(read('new.ts')).toBe('one\n');
  });

  it('Esc changes nothing', async () => {
    claude('a.ts', 'a\n', 'b\n');
    const app = open();
    await shows(app, 'a.ts');
    await press(app, 'x', 'Undo it. Why?');
    await press(app, '\x1b', 'y ok');
    expect(read('a.ts')).toBe('b\n');
    expect(loadState().review[0]?.status ?? 'new').toBe('new');
    expect(pendingNotes()).toEqual([]);
  });

  it('you have edited the file since: Claude is asked instead', async () => {
    claude('a.ts', 'a\nb\n', 'a\nB\n');
    fs.writeFileSync(at('a.ts'), 'a\nB, mine\n');
    const app = open();
    await shows(app, 'a.ts');
    await press(app, 'x', 'The file changed since');
    expect(app.lastFrame()).toContain('Ask Claude to undo it');
    await press(app, '\r', 'Noted');
    expect(read('a.ts')).toBe('a\nB, mine\n');
    expect(pendingNotes()[0].text).toContain('The panel could not take them out itself, so they are still in the file on disk.');
    expect(loadState().review[0].undone).toBeUndefined();
  });

  it('with relay off there is nobody to ask, and nobody is told', async () => {
    claude('a.ts', 'a\nb\n', 'a\nB\n');
    claude('b.ts', 'a\nb\n', 'a\nB\n');
    fs.writeFileSync(at('a.ts'), 'a\nB, mine\n');
    const app = open({ feedback: false });
    await shows(app, 'b.ts');
    await press(app, 'x', "Can't undo it here");
    await press(app, 'l', 'b.ts  edit');
    await press(app, 'x', 'is not told');
    await press(app, '\r', 'Undone');
    expect(read('b.ts')).toBe('a\nb\n');
    expect(pendingNotes()).toEqual([]);
  });

  it('Claude changes the file while you type: Enter shows you first', async () => {
    const v0 = lines(40);
    const v1 = v0.replace('line 5\n', 'five\n');
    const v2 = v1.replace('line 30\n', 'thirty\n');
    claude('a.ts', v0, v1);
    const app = open();
    await shows(app, 'a.ts');
    await press(app, 'x', 'Undo it. Why?');
    await type(app, 'not needed');
    claude('a.ts', v1, v2);
    await shows(app, 'thirty');
    await press(app, '\r', 'changed this file again');
    expect(read('a.ts')).toBe(v2);
    await press(app, '\r', 'Undone');
    expect(read('a.ts')).toBe(v0);
    expect(pendingNotes()[0].text).toContain('not needed');
  });

  it('Claude has heard already: u tells it that the change is back', async () => {
    claude('a.ts', 'a\n', 'b\n');
    const app = open();
    await shows(app, 'a.ts');
    await press(app, 'x', 'Undo it. Why?');
    await press(app, '\r', 'Undone');
    expect(claimNotes()).toHaveLength(1);
    await press(app, 'u', 'Back as it was');
    expect(pendingNotes()[0].text).toBe('the user put your changes to this file back after all: they are in the file again.');
  });

  it('changed since it was taken back: u leaves the file and says where the old one is', async () => {
    claude('a.ts', 'a\n', 'b\n');
    const app = open({}, 100);
    await shows(app, 'a.ts');
    await press(app, 'x', 'Undo it. Why?');
    await press(app, '\r', 'Undone');
    fs.writeFileSync(at('a.ts'), 'mine\n');
    await press(app, 'u', 'Not put back');
    expect(read('a.ts')).toBe('mine\n');
    const kept = fs.readdirSync(path.join(home, 'undone'));
    expect(kept).toHaveLength(1);
    expect(fs.readFileSync(path.join(home, 'undone', kept[0]), 'utf8')).toBe('b\n');
  });

  it('Claude changing a file you took back starts over with the new change alone', async () => {
    claude('a.ts', 'a\n', 'b\n');
    const app = open();
    await shows(app, 'a.ts');
    await press(app, 'x', 'Undo it. Why?');
    await press(app, '\r', 'Undone');
    claude('a.ts', 'a\n', 'a, better\n');
    await shows(app, 'a, better');
    expect(app.lastFrame()).toContain('edit +1 -1');
    await sleep(900);
    await press(app, 'y', '✓ +1⚡');
    const [card] = loadState().review;
    expect([card.status, card.undone, card.more, card.patch!.length]).toEqual(['ok', undefined, undefined, 1]);
  });
});

describe('a file changed again while you write a note on it', () => {
  it('the note goes, and what is new still waits: typing it was not reading that', async () => {
    const v0 = lines(60);
    const v1 = v0.replace('line 5\n', 'five\n');
    claude('a.ts', v0, v1);
    const app = open();
    await shows(app, 'five');
    await sleep(900);
    await press(app, 'n', 'Enter send');
    await type(app, 'why that?');
    claude('a.ts', v1, v1.replace('line 40\n', 'forty\n'));
    await shows(app, 'forty');
    await sleep(900);
    await press(app, '\r', 'its new part still waits');
    expect(pendingNotes().map((n) => n.text)).toEqual(['why that?']);
    const f = app.lastFrame();
    expect(f).toContain('You wrote: why that?');
    expect(f.indexOf('changed since you read it')).toBeLessThan(f.indexOf('forty'));
    expect(f.indexOf('forty')).toBeLessThan(f.indexOf('already read'));
    expect(loadState().totals).toMatchObject({ reviewed: 0, flagged: 0 });
    await press(app, 'y', 'not read yet'); // the reading time starts over with the new part
  });
});

describe('a file changed again after you decided on it', () => {
  it('waits again when a command took out some of what you had approved', async () => {
    const v0 = lines(60);
    commit({ 'a.ts': v0 });
    const v1 = v0.replace('line 5\n', 'five\n');
    command({ 'a.ts': v1.replace('line 40\n', 'forty\n') });
    const app = open();
    await shows(app, 'forty');
    await sleep(900);
    await press(app, 'y', 'All caught up');
    command({ 'a.ts': v1 });
    await shows(app, 'a command took out 1 change you had read');
    expect(app.lastFrame()).toContain('five');
    expect(app.lastFrame()).not.toContain('forty');
    await sleep(900);
    await press(app, 'y', 'All caught up');
    command({ 'a.ts': v1.replace('five', 'Five') });
    await shows(app, 'changed since you read it');
    expect(app.lastFrame()).toContain('changed again +1 -1');
    expect(app.lastFrame()).not.toContain('already read'); // none of that is there any more
  });

  it('a file edited and then formatted is shown once, as it is now', async () => {
    const v0 = lines(60);
    commit({ 'a.ts': v0 });
    const v1 = v0.replace('line 5\n', 'five( a,b )\n');
    claude('a.ts', v0, v1);
    const app = open();
    await shows(app, 'five( a,b )');
    command({ 'a.ts': v1.replace('five( a,b )', 'five(a, b)') });
    await shows(app, 'edits + a command · vs last commit +1 -1');
    expect(app.lastFrame()).toContain('five(a, b)');
    expect(app.lastFrame()).not.toContain('five( a,b )');
    await press(app, 'x', 'Undo it. Why?');
    await press(app, '\r', 'Undone');
    expect(read('a.ts')).toBe(v0);
  });

  it('shows what is new first, and only that has to be read', async () => {
    const v0 = lines(60);
    const v1 = v0.replace('line 5\n', 'five\n');
    log({ t: Date.now(), k: 'prompt', sid: 's', cwd: dir });
    claude('a.ts', v0, v1);
    const app = open();
    await shows(app, 'five');
    await sleep(900);
    await press(app, 'y', '✓ +1⚡');
    claude('a.ts', v1, v1.replace('line 40\n', 'forty\n'));
    await shows(app, 'changed since you read it');
    const f = app.lastFrame();
    expect(f).toContain('changed again +1 -1');
    expect(f.indexOf('forty')).toBeLessThan(f.indexOf('already read'));
    expect(f.indexOf('already read')).toBeLessThan(f.indexOf('five'));
  });
});

describe('u with nothing to put back', () => {
  it('says so, and where the file is as it was before you last took something back', async () => {
    claude('a.ts', 'a\n', 'A\n');
    claude('b.ts', 'b\n', 'B\n');
    const app = open({}, 200);
    for (const name of ['a.ts', 'b.ts']) {
      await shows(app, `${name}  edit`);
      await press(app, 'x', 'Undo it. Why?');
      await press(app, '\r', 'u puts it back');
    }
    await press(app, 'u', 'Back as it was');
    await press(app, 'u', 'u only puts back what you just undid');
    const [copy] = fs.readdirSync(path.join(home, 'undone'));
    expect(copy).toMatch(/-a\.ts$/);
    expect(app.lastFrame()).toContain(copy);
    fs.rmSync(path.join(home, 'undone'), { recursive: true });
    await press(app, 'u', 'nothing right now');
  });
});

describe('in a narrow pane', () => {
  it.each([
    ['zh', 60],
    ['en', 60],
    ['zh', 40],
    ['en', 40],
  ] as const)('every step fits (%s, %i columns)', { timeout: 15_000 }, async (lang, cols) => {
    const before = lines(60);
    commit({ 'b.ts': before });
    claude('a.ts', before, before.replace('line 5\n', 'five\n').replace('line 30\n', 'thirty\n'));
    fs.writeFileSync(at('b.ts'), before.replace('line 5\n', 'five\n').replace('line 30\n', 'thirty\n'));
    const [edit] = shellEdits(dir, 60_000, Date.now(), 'node gen.js', 20_000)!.filter((e) => e.file === at('b.ts'));
    log({ t: Date.now(), k: 'tool', sid: 's', cwd: dir, tool: 'Bash', edits: [edit] });
    const app = open({ lang }, cols);
    const fits = () => expect(widest(app.lastFrame()), app.lastFrame()).toBeLessThanOrEqual(cols);
    const footer = () => app.lastFrame().trimEnd().split('\n').at(-1)!;
    // Said right above the line you type on, whole at 60 columns: the footer can have a message over it.
    const warns = (zh: string, en: string) => {
      const all = app.lastFrame().split('\n').map((l) => l.trim());
      expect(all[all.findIndex((l) => l.startsWith(lang === 'zh' ? '✗ 撤掉的原因' : '✗ Undo it. Why?')) - 1]).toMatch(cols === 60 ? (lang === 'zh' ? zh : en) : (lang === 'zh' ? zh : en).slice(0, 12));
      expect(footer()).toMatch(/Esc/);
    };
    await shows(app, 'a.ts');
    fits();
    await press(app, 'x', lang === 'zh' ? '撤掉哪一处' : 'Undo which');
    fits();
    expect(footer()).toMatch(/Esc/);
    await press(app, '1', '✗ @@ -2 +2 @@');
    fits();
    expect(app.lastFrame()).not.toContain('✗ @@ -27');
    expect(footer()).toMatch(/Esc/);
    await press(app, '\x1b', 'y ');
    await press(app, 'l', lang === 'zh' ? '命令改的' : 'by a command');
    await press(app, 'x', '[1]');
    await press(app, '1', '✗ @@ -2 +2 @@');
    fits();
    warns('这一处会回到上次提交，你自己没提交的也会撤', 'That part as committed: your edits go too');
    await press(app, '\x1b', 'y ');
    await press(app, 'x', '[1]');
    await press(app, '\r', lang === 'zh' ? '原因' : 'Why?');
    fits();
    warns('会回到上次提交，你自己没提交的也会撤', 'Back to the last commit: your edits go too');
    await press(app, '\x1b', 'y ');
    git('commit', '-qam', 'since');
    await press(app, 'x', '[1]');
    await press(app, '\r', lang === 'zh' ? '原因' : 'Why?');
    fits();
    warns('会回到命令改之前，你自己没提交的也会撤', 'Back to before the command: your edits go too'); // no commit to name
    await press(app, '\r', lang === 'zh' ? '提交里还有它' : 'still in your commit');
    fits();
    expect(read('b.ts')).toBe(before);
  });
});

describe('a note on a long change', () => {
  it('says which lines were on screen', async () => {
    claude('a.ts', null, lines(200));
    const app = open();
    await shows(app, 'line 1');
    app.stdin.write(' '); // a page further
    const top = () => Number(/\+ line (\d+)/.exec(app.lastFrame())![1]);
    for (let i = 0; i < 100 && top() < 5; i++) await sleep(20);
    const from1 = top();
    await press(app, 'n', `Enter send (lines ${from1}-`);
    await type(app, 'why these?');
    await press(app, '\r', 'Noted for Claude');
    const [from, to] = /^lines (\d+)-(\d+)$/.exec(pendingNotes()[0].at!)!.slice(1).map(Number);
    expect(from).toBe(from1);
    expect(from1).toBeGreaterThan(5);
    expect(to - from).toBeGreaterThan(5);
  });
});

describe('a note on a change that is further down by now', () => {
  it('says where its lines are, not where they were', async () => {
    const v0 = lines(80);
    const v1 = v0.replace('line 40\n', Array.from({ length: 30 }, (_, i) => `new ${i}\n`).join(''));
    claude('a.ts', v0, v1);
    claude('a.ts', v1, `one\ntwo\nthree\n${v1}`);
    const app = open();
    await shows(app, 'a.ts  2 edits');
    await press(app, 'n', 'Enter send (lines 40-'); // it was at 37 when Claude made it
    await press(app, '\x1b', 'y ok');
  });
});

describe('a note on several changes', () => {
  it('names the lines of each one on screen', async () => {
    const before = lines(60);
    const after = before.replace('line 20\n', 'twenty\n').replace('line 50\n', Array.from({ length: 30 }, (_, i) => `new ${i}\n`).join(''));
    claude('a.ts', before, after);
    const app = open();
    await shows(app, 'twenty');
    await press(app, 'n', 'Enter send (lines 17-23, 47-');
    await press(app, '\x1b', 'y ok');
  });
});

describe('in the demo', () => {
  it('x and u work, and touch no file', async () => {
    const stop = startDemo(0.1, 'en');
    try {
      const app = open();
      await shows(app, '● payment.ts');
      await press(app, 'x', 'Undo which change?');
      await press(app, '\r', 'Undo it. Why?');
      await press(app, '\r', '✗ orders.ts');
      await press(app, 'u', '● orders.ts');
      expect(fs.existsSync(path.join(home, 'undone'))).toBe(false);
    } finally {
      stop();
    }
  });
});

describe('only what was on screen counts as read', () => {
  const changed = (n: number) => lines(80).replace('line 5\n', 'five\n').replace(`line ${n}\n`, 'further down\n').replace('line 70\n', 'seventy\n');

  it('a change further down has to be scrolled to first', async () => {
    claude('a.ts', lines(80), changed(40));
    claude('b.ts', lines(80), changed(40));
    const app = open();
    await shows(app, 'five');
    await sleep(1200);
    await press(app, 'y', 'not counted: 1 change never on screen'); // the first two fit
    expect(loadState().totals).toMatchObject({ reviewed: 0, skimmed: 1 });
    await shows(app, 'b.ts  edit');
    await press(app, ' ', 'seventy');
    await sleep(1200);
    await press(app, 'y', '✓ +1⚡');
    expect(loadState().totals).toMatchObject({ reviewed: 1, skimmed: 1 });
  });

  it('a note on the first of them, or undoing them all, is no way around that', async () => {
    claude('a.ts', lines(80), changed(40));
    claude('b.ts', lines(80), changed(40));
    const app = open();
    await shows(app, 'five');
    await sleep(1200);
    await press(app, 'n', 'Enter send');
    await type(app, 'why five?');
    await press(app, '\r', 'not all read, so not counted');
    expect(pendingNotes()[0].text).toBe('why five?');
    await shows(app, 'b.ts  edit');
    await sleep(1200);
    await press(app, 'x', 'Undo which change?');
    await press(app, '\r', 'Undo it. Why?');
    await press(app, '\r', 'not all read: not counted');
    expect(read('b.ts')).toBe(lines(80));
    expect(loadState().totals).toMatchObject({ flagged: 0, skimmed: 2 });
    // Claude does something about it: what never was on screen is as new as that.
    claude('a.ts', changed(40), changed(40).replace('five\n', 'FIVE\n'));
    await shows(app, 'changed again +2 -2');
    const news = () => cardDiff(loadState().review[0]).filter((l) => l.type === 'add' && !l.seen).map((l) => l.text);
    for (let i = 0; i < 250 && news().length !== 2; i++) await sleep(20); // saved every 3 s
    expect(news()).toEqual(['seventy', 'FIVE']);
  }, 15_000);

  it('what a card leaves out counts once it was opened in the editor', async () => {
    const part = (file: string, more: object) => log({ t: Date.now(), k: 'tool', sid: 's', cwd: dir, tool: 'Edit', edit: { file: at(file), kind: 'edit', ...more } });
    const patch = [{ oldStart: 1, newStart: 1, lines: ['-a', '+A'] }];
    const was = { ...editor };
    editor.command = (file, line) => ({ name: 'ed', file: 'ed', args: [file, String(line)] }) as unknown as ReturnType<typeof was.command>;
    editor.open = async () => 'ok';
    try {
      for (const name of ['a.ts', 'b.ts', 'c.png']) fs.writeFileSync(at(name), 'A\n');
      part('a.ts', { patch, clip: { add: 1, del: 0 } });
      part('b.ts', { patch, clip: { add: 1, del: 0 } });
      part('c.png', { kind: 'shell', base: 'abc', noText: 'binary' });
      const app = open();
      await shows(app, '1 more line not shown (o opens the file)');
      await sleep(900);
      await press(app, 'y', 'not counted: not all of it fits here (o)');
      await shows(app, 'b.ts  edit');
      await press(app, 'o', 'Opened in ed');
      await sleep(900);
      await press(app, 'y', '✓ +1⚡');
      await shows(app, 'binary file: contents not shown (o opens it)');
      await sleep(900);
      await press(app, 'y', 'not counted: not all of it fits here (o)');
      expect(loadState().totals).toMatchObject({ reviewed: 1, skimmed: 2 });
    } finally {
      Object.assign(editor, was);
    }
  });

  it('so does a line that is too long for the log', () =>
    withEditor(async () => {
      for (const name of ['a.json', 'b.json']) {
        fs.writeFileSync(at(name), 'A\n');
        log({ t: Date.now(), k: 'tool', sid: 's', cwd: dir, tool: 'Edit', edit: { file: at(name), kind: 'edit', patch: [{ oldStart: 1, newStart: 1, lines: ['-a …', '+A …'], long: 2 }] } });
      }
      const app = open();
      await shows(app, '… 2 lines are too long to show whole (o opens the file)');
      expect(app.lastFrame()).toContain('a.json  edit +1 -1');
      await sleep(900);
      await press(app, 'y', 'not counted: not all of it fits here (o)');
      await shows(app, 'b.json  edit');
      await press(app, 'o', 'Opened in ed');
      await sleep(900);
      await press(app, 'y', '✓ +1⚡');
      expect(loadState().totals).toMatchObject({ reviewed: 1, skimmed: 1 });
    }));

  it('the old lines of a change alone do not: its new ones have to be on screen', async () => {
    const was = lines(20);
    const now = was.replace(/line (5|6|7|8|9|1[0-6])\n/g, (_, n) => (n === '5' ? 'all in one\n' : ''));
    claude('a.ts', was, now);
    claude('b.ts', was, now);
    const app = open({}, 60, 18);
    await shows(app, 'a.ts  edit +1 -12');
    expect(app.lastFrame()).toContain('- line 7');
    expect(app.lastFrame()).not.toContain('+ all in one');
    await sleep(1900);
    await press(app, 'y', 'not counted: 1 change never on screen');
    await shows(app, 'b.ts  edit');
    await press(app, ' ', '- line 16');
    await press(app, ' ', '+ all in one');
    await sleep(1900);
    await press(app, 'y', '✓ +1⚡');
  }, 15_000);

  /** An editor that opens anything: `o` is what matters here. */
  const withEditor = async (f: () => Promise<void>) => {
    const was = { ...editor };
    editor.command = (file, line) => ({ name: 'ed', file: 'ed', args: [file, String(line)] }) as unknown as ReturnType<typeof was.command>;
    editor.open = async () => 'ok';
    try {
      await f();
    } finally {
      Object.assign(editor, was);
    }
  };
  const long = (c: string) => Array.from({ length: 450 }, (_, i) => `${c} ${i}\n`).join('') + lines(20);
  /** Pages down to the end of what the card has, some 44 screens: by time, since a busy machine loses keys. */
  const toTheEnd = async (app: Panel) => {
    const end = 'more lines not shown (o opens the file)';
    for (const until = Date.now() + 8000; !app.lastFrame().includes(end) && Date.now() < until; ) {
      app.stdin.write(' ');
      await sleep(40);
    }
    expect(app.lastFrame()).toContain(end);
  };

  it('a note on what a card does show does not make the rest of it read', async () => {
    const [v0, v1] = [`${long('a')}admin=false\n`, `${long('b')}admin=true\n`];
    claude('a.ts', v0, v1);
    const app = open();
    await shows(app, 'a.ts  edit');
    await toTheEnd(app);
    await sleep(4200); // 800 lines and more: long enough to have read what is there
    await press(app, 'n', 'Enter send');
    await type(app, 'start at 1');
    await press(app, '\r', 'not all read, so not counted');
    // Claude does so: that is new, the lines you saw are not, and the ones the card never had are as unread as before.
    claude('a.ts', v1, v1.replace('b 0\n', 'b 1\n'));
    await shows(app, 'changed since you read it');
    await sleep(4500);
    await press(app, 'y', 'not counted: not all of it fits here (o)');
    expect(loadState().totals).toMatchObject({ reviewed: 0, flagged: 0 });
  }, 30_000);

  it('nor does opening the file count, once it is not what the card is about', async () =>
    withEditor(async () => {
      const [v0, v1] = [long('a'), long('b')];
      for (const name of ['a.ts', 'b.ts', 'c.ts']) claude(name, v0, v1);
      const later = (name: string, text: string, s: number) => {
        fs.writeFileSync(at(name), text);
        fs.utimesSync(at(name), new Date(), new Date(Date.now() + s * 1000));
      };
      later('a.ts', 'written over in the next turn\n', 60);
      later('b.ts', v1.replace(/\n/g, ';\n'), 2); // a formatter, right after
      const app = open();
      const look = async (name: string, opened: string, decided: string) => {
        await shows(app, `${name}  edit`);
        const since = Date.now();
        await press(app, 'o', opened);
        await toTheEnd(app);
        await sleep(Math.max(500, since + 4500 - Date.now())); // that many lines count as read after four seconds
        await press(app, 'y', decided);
      };
      await look('a.ts', 'Opened in ed, but the file has changed since this card', 'not counted: you opened a later version');
      await look('b.ts', 'Opened in ed at line', '✓ +1⚡');
      await look('c.ts', 'Opened in ed at line', '✓ +1⚡');
      expect(loadState().totals).toMatchObject({ reviewed: 2, skimmed: 1 });
    }), 45_000);

  it('nor when Claude wrote over the file in its next turn, however soon', async () =>
    withEditor(async () => {
      const [v0, v1] = [long('a'), long('b')];
      claude('a.ts', v0, v1);
      await sleep(5);
      log({ t: Date.now(), k: 'prompt', sid: 's', cwd: dir, p: 'shorter' });
      claude('a.ts', v1, 'written over\n');
      const app = open();
      await shows(app, 'turn 1/2');
      await press(app, ']', 'turn 2/2');
      await press(app, 'o', 'Opened in ed, but the file has changed since this card');
    }));

  it('nor does the start of a long line that only got something new further on', async () => {
    const para = 'Cowait keeps a copy of what a file held before each rewrite that is too large for the log. '.repeat(6);
    for (const name of ['a.md', 'b.md']) claude(name, `${para}Old.\n`, `${para}New.\n`);
    const app = open({}, 60, 14);
    await shows(app, 'a.md  edit +1 -1');
    expect(app.lastFrame()).toMatch(/\+ …/);
    expect(app.lastFrame()).not.toContain('New.');
    await sleep(1500);
    await press(app, 'y', 'not counted: 1 change never on screen');
    await shows(app, 'b.md  edit');
    await press(app, ' ', 'New.');
    await sleep(1500);
    await press(app, 'y', '✓ +1⚡');
    expect(loadState().totals).toMatchObject({ reviewed: 1, skimmed: 1 });
  });

  it.each([
    ['with the tip of a first visit and another file', 16, true],
    ['in the shortest pane', 11, false],
  ] as const)('a change counts once the pane has shown it: %s', async (_, rows, first) => {
    const before = 'settings:\nadmin=false\n';
    claude('a.ts', before, before.replace('false', 'true'));
    if (first) claude('b.ts', 'a\n', 'b\n');
    const app = open({}, 60, rows, { ...ready(), tips: first ? [] : ready().tips });
    await shows(app, 'settings:');
    await sleep(1500);
    if (!app.lastFrame().includes('admin=')) {
      expect(app.lastFrame()).toContain('more lines (↓)');
      await press(app, 'y', 'not counted: 1 change never on screen');
      expect(loadState().totals.reviewed).toBe(0);
    } else await press(app, 'y', '✓ +1⚡');
    expect(rows > 11).toBe(loadState().totals.reviewed === 1); // there is room for all of it in 16 rows
  });

  it('every line of a change can be scrolled to in a short pane', async () => {
    claude('a.ts', lines(9), lines(9).replace('line 2\n', 'two\n').replace('line 8\n', 'eight\n'));
    claude('b.ts', 'a\n', 'b\n');
    for (const rows of [11, 12, 13, 14]) {
      const app = open({}, 60, rows);
      await shows(app, 'a.ts');
      const seen = new Set<string>();
      for (let i = 0; i < 12; i++) {
        for (const l of app.lastFrame().split('\n')) seen.add(l.trim());
        app.stdin.write('j');
        await sleep(40);
      }
      expect([...seen].filter((l) => /^\d+ [-+]/.test(l)), `${rows} rows`).toEqual(['2 - line 2', '2 + two', '8 - line 8', '8 + eight']);
      app.unmount();
    }
  }, 15_000);

  it('nor does what the view jumped away from before it was drawn', async () => {
    const v0 = lines(80);
    commit({ 'a.ts': v0 });
    command({ 'a.ts': changed(40) });
    const app = open();
    await shows(app, 'five');
    await press(app, ' ', 'seventy');
    command({ 'a.ts': changed(40).replace('five\n', 'FIVE\n').replace('seventy\n', 'SEVENTY\n') });
    await shows(app, 'FIVE');
    expect(app.lastFrame()).not.toContain('SEVENTY');
    await sleep(1200);
    await press(app, 'y', 'not counted: 1 change never on screen');
  });

  it('nor does what comes in further up, out of sight: it is scrolled to', async () => {
    const v0 = lines(80);
    commit({ 'a.ts': v0 });
    const v1 = Array.from({ length: 30 }, (_, i) => i + 40).reduce((s, n) => s.replace(`line ${n}\n`, `new ${n}\n`), v0);
    command({ 'a.ts': v1 });
    const app = open();
    await shows(app, '- line 40');
    for (let i = 0; i < 9 && !app.lastFrame().includes('+ new 69'); i++) await press(app, ' ', 'a.ts');
    expect(app.lastFrame()).toContain('+ new 69');
    command({ 'a.ts': v1.replace('line 2\n', 'unsafe\n') });
    await shows(app, 'unsafe');
  });

  it('names alone are nothing to read', async () => {
    commit({ 'x.txt': 'x\n' });
    const files = Array.from({ length: 42 }, (_, i) => `f${i}.txt`);
    command(Object.fromEntries(files.map((f) => [f, 'x\n'])));
    const app = open();
    await shows(app, 'by a command');
    for (let i = 0; i < 45 && !app.lastFrame().includes('2 more files'); i++) await press(app, 'l', '@@');
    await shows(app, '2 more files  by a command');
    expect(app.lastFrame()).toContain('One command changed too many files to show. 2 more:');
    expect(widest(app.lastFrame())).toBeLessThanOrEqual(60);
    for (const key of ['x', 'o']) await press(app, key, 'Only names here: open them one by one');
    await sleep(900);
    await press(app, 'y', 'not counted as reviewed: only names here');
  });
});

describe('what is on the last line', () => {
  it('what Enter will do to your file is not covered by what the last key did', async () => {
    commit({ 'b.ts': 'base\n' });
    claude('a.ts', 'a\n', 'A\n');
    fs.writeFileSync(at('b.ts'), 'yours\n');
    command({ 'b.ts': 'yours\nand a command\'s\n' });
    const app = open();
    await shows(app, 'a.ts  edit');
    await sleep(900);
    await press(app, 'y', '✓ +1⚡');
    await press(app, 'x', 'Undo it. Why?');
    await shows(app, 'Back to the last commit: your edits go too');
    expect(app.lastFrame()).not.toContain('✓ +1⚡');
  });

  it('nor by the word on the file before, which had to wait for an achievement', async () => {
    claude('a.ts', 'a\n', 'A\n');
    claude('b.ts', 'b\n', 'B\n');
    claude('c.ts', null, 'c\n');
    const app = open();
    await shows(app, 'a.ts  edit');
    await sleep(900);
    await press(app, 'y', '✓ +1⚡');
    await shows(app, 'Achievement');
    await press(app, 'y', 'c.ts  new file');
    await press(app, 'x', 'Undo it. Why?');
    await shows(app, 'Enter delete this new file');
    expect(app.lastFrame()).not.toContain('✓ +1⚡');
  });

  it('nor by the word that the file has changed since you began: both are said', async () => {
    const v0 = `${lines(40)}owner=base\n`;
    commit({ 'a.ts': v0 });
    const v1 = v0.replace('line 5\n', 'five\n');
    claude('a.ts', v0, v1);
    const app = open();
    await shows(app, 'a.ts  edit');
    await press(app, 'x', 'Undo it. Why?');
    expect(app.lastFrame()).not.toContain('your edits go too');
    // You change something at the end, and a command of Claude's something at the top: what goes by now is all of it.
    command({ 'a.ts': v1.replace('line 6\n', 'six\n').replace('=base', '=mine') });
    await shows(app, 'edits + a command');
    await press(app, '\r', 'Claude just changed this file again: look, then press Enter');
    expect(app.lastFrame()).toContain('Back to the last commit: your edits go too');
    expect(read('a.ts')).toContain('owner=mine');
    await press(app, '\x1b', 'y ok');
    expect(app.lastFrame()).not.toContain('your edits go too');
  });

  it('nor by the word that Claude got a note of yours, which waits till you are done', async () => {
    claude('a.ts', 'a\n', 'A\n');
    commit({ 'b.ts': 'base\n' });
    command({ 'b.ts': 'made\n' });
    const app = open();
    await shows(app, 'a.ts  edit');
    await press(app, 'n', 'Enter send');
    await type(app, 'why?');
    await press(app, '\r', 'Noted for Claude');
    await press(app, 'x', 'Back to the last commit');
    log({ t: Date.now(), k: 'delivered', sid: 's', ids: [pendingNotes()[0].id] });
    for (let i = 0; i < 100 && !loadState().notes.some((n) => n.delivered); i++) await sleep(20);
    await sleep(100);
    expect(app.lastFrame()).toContain('Back to the last commit');
    await press(app, '\x1b', 'Claude got your note');
  });

  it('a pane made too narrow while you were asked why gives the keys back', async () => {
    claude('a.ts', 'a\n', 'A\n');
    const app = open();
    await shows(app, 'a.ts');
    await press(app, 'x', 'Undo it. Why?');
    app.resize(39, 26);
    await shows(app, 'at least 40 columns');
    app.resize(60, 26);
    await shows(app, 'a.ts');
    await press(app, '?', 'Only what you read counts');
  });
});

describe('without relaying', () => {
  it('what you wrote stays on the card, though the file changed while you did', async () => {
    claude('a.ts', 'a\n', 'A\n');
    const app = open({ feedback: false });
    await shows(app, 'a.ts');
    await sleep(900);
    await press(app, 'n', 'it stays here');
    await type(app, 'my own reminder');
    claude('a.ts', 'A\n', 'A\nb\n');
    await shows(app, 'edit 2');
    await press(app, '\r', 'You wrote: my own reminder');
    await press(app, 'n', 'it stays here');
    await type(app, 'and more');
    await press(app, '\r', 'Flagged');
    expect(loadState().review[0].note).toBe('my own reminder · and more');
    expect(pendingNotes()).toEqual([]);
  });

  it('so does why you took one change back, and it is still there when the rest goes too', async () => {
    const before = lines(60);
    claude('a.ts', before, before.replace('line 5\n', 'five\n').replace('line 30\n', 'thirty\n'));
    const app = open({ feedback: false });
    await shows(app, 'a.ts');
    await press(app, 'x', 'Undo which change?');
    await press(app, '1', 'Undo it. Why?');
    await type(app, 'wrong behavior');
    await press(app, '\r', 'You wrote: wrong behavior');
    expect(loadState().review[0]).toMatchObject({ status: 'new', note: 'wrong behavior' });
    await press(app, 'x', 'Undo it. Why?');
    await press(app, '\r', 'All caught up');
    expect(read('a.ts')).toBe(before);
    expect(loadState().review[0]).toMatchObject({ undone: true, note: 'wrong behavior' });
    expect(pendingNotes()).toEqual([]);
  });
});

describe('put back after all', () => {
  it('what you wrote about the other changes since then stays, and nothing is paid for twice', async () => {
    const before = lines(60);
    claude('a.ts', before, before.replace('line 5\n', 'five\n').replace('line 20\n', 'twenty\n'));
    const app = open({ feedback: false });
    await shows(app, 'a.ts');
    await sleep(1200);
    await press(app, 'x', 'Undo which change?');
    await press(app, '2', 'Undo it. Why?');
    await press(app, '\r', 'Undone, just that one');
    await press(app, 'n', 'it stays here');
    await type(app, 'keep five');
    await press(app, '\r', 'Flagged');
    await press(app, 'u', 'You wrote: keep five');
    expect(read('a.ts')).toContain('twenty');
    await sleep(1200);
    await press(app, 'y', '✓ Approved'); // the energy for reading it was for the note
    expect(loadState().review[0]).toMatchObject({ status: 'ok', note: 'keep five' });
    expect(loadState().totals).toMatchObject({ reviewed: 1, flagged: 0 });
  }, 15_000);
});

describe('energy', () => {
  it('a change undone in a blink and put back still pays when you do read it', async () => {
    claude('a.ts', 'a\n', 'A\n');
    const app = open();
    await shows(app, 'a.ts');
    await press(app, 'x', 'Undo it. Why?');
    await press(app, '\r', 'not all read: not counted');
    await press(app, 'u', 'Back as it was');
    await sleep(900);
    await press(app, 'y', '✓ +1⚡');
  });
});

describe('a change that is committed already', () => {
  it('says so, and that the commit still has it once it is gone from the file', async () => {
    commit({ 'a.ts': 'a\n' });
    fs.writeFileSync(at('a.ts'), 'A\n');
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qam', 'by the command'], { cwd: dir, stdio: 'pipe' });
    command({});
    const app = open();
    await shows(app, 'a.ts  by a command · committed');
    await sleep(900);
    await press(app, 'x', 'Back to before the command');
    await press(app, '\r', 'Undone on disk, still in your commit');
    expect(fs.readFileSync(at('a.ts'), 'utf8')).toBe('a\n');
    expect(pendingNotes()[0].text).toContain('the last commit still has them');
  });
});
