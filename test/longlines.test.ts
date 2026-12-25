/** Lines too long to show whole: the card shows what changed in them, and taking that back is exact all the same. */
import { beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { readPatch, type PatchHunk } from '../src/events.js';
import { cardDiff, diffStats } from '../src/engine/diff.js';
import { applyVerdict } from '../src/engine/economy.js';
import { applyEvents } from '../src/engine/reducer.js';
import { newState, type ReviewCard } from '../src/engine/state.js';
import { shellEdits } from '../src/shelledits.js';
import { undo } from '../src/undo.js';
import { edited, tempHome } from './helpers.js';

let dir = '';
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(tempHome(), 'project-'));
});
const at = (name: string) => path.join(dir, name);

const card = (before: string, after: string, name = 'README.md'): ReviewCard => {
  fs.writeFileSync(at(name), after);
  const s = newState();
  applyEvents(s, [edited(dir, name, before, after)]);
  return s.review[0];
};
/** A paragraph of a text is one line. */
const para = 'Cowait keeps a copy of what a file held before each rewrite that is too large for the log. '.repeat(6);
const shown = (c: ReviewCard, type: 'add' | 'del') => cardDiff(c).filter((l) => l.type === type).map((l) => l.text);

describe('a line too long to show whole', () => {
  it('shows what changed in it, wherever that is', () => {
    const end = card(`# A\n\n${para}Copies are kept for 7 days.\n`, `# A\n\n${para}Copies are uploaded.\n`);
    expect(shown(end, 'del')).toEqual([expect.stringMatching(/^… .{60,110}Copies are kept for 7 days\.$/)]);
    expect(shown(end, 'add')).toEqual([expect.stringMatching(/^… .{60,110}Copies are uploaded\.$/)]);
    const start = card(`Always: ${para}\n`, `Never: ${para}\n`);
    expect(shown(start, 'add')).toEqual([expect.stringMatching(/^Never: .{60,110} …$/)]);
    const middle = card(`${para}Keep it. ${para}\n`, `${para}Drop it. ${para}\n`);
    expect(shown(middle, 'add')).toEqual([expect.stringMatching(/^… .{60,110}Drop it\. .{60,110} …$/)]);
    for (const c of [end, start, middle]) expect(c.patch![0].long).toBeUndefined();
  });

  it('is compared with the line it was, not with the one it stands beside', () => {
    const [a, b] = [`First. ${para}`, `Second. ${para}`];
    const c = card(`${a}\n${b}\n`, `${b}One more thing.\n`);
    expect(shown(c, 'add')).toEqual([expect.stringMatching(/^… .{60,110}One more thing\.$/)]);
  });

  it('is shown whole when all of it is new, up to what the log takes', () => {
    expect(shown(card('# A\n', `# A\n${para}\n`), 'add')).toEqual([para]);
    const c = card(`${'a'.repeat(5000)}\n`, `${'b'.repeat(9000)}\n`);
    expect(shown(c, 'add')).toEqual([`${'b'.repeat(4000)} …`]);
    expect(cardDiff(c).at(-1)).toMatchObject({ type: 'cut', text: 'long', no: 2 });
  });

  it('says how it starts when it only stands beside a change', () => {
    const c = card(`${para}\na\n`, `${para}\nb\n`);
    const [ctx] = cardDiff(c).filter((l) => l.type === 'ctx');
    expect(ctx.text).toMatch(/^Cowait keeps .{150,190} …$/);
  });

  it('is never cut through a character', () => {
    const c = card(`${'😀'.repeat(300)}a${'😀'.repeat(300)}\n`, `${'😀'.repeat(300)}b${'😀'.repeat(300)}\n`);
    for (const t of [...shown(c, 'add'), ...shown(c, 'del')]) expect(t).toMatch(/^… (😀)+[ab](😀)+ …$/u);
  });

  it.each([
    ['in a paragraph', `# A\n\n${para}Copies are kept for 7 days.\n\nEnd\n`, `# A\n\n${para}Copies are uploaded.\n\nEnd\n`],
    ['in one line of data', `{"items":[${'{"ok":true},'.repeat(200)}{}],"admin":false}\n`, `{"items":[${'{"ok":true},'.repeat(200)}{}],"admin":true}\n`],
    ['with tabs in front, and more of them', `\t${para}a\n\tx\n`, `\t\t${para}b\n\tx\n`],
    ['all of it, longer than the log takes', `${'a'.repeat(5000)}\nx\n`, `${'b'.repeat(9000)}\nx\n`],
    ['that starts and ends with the marks', `… ${para} …\n`, `… ${para}! …\n`],
  ])('is put back to the letter: %s', (_, before, after) => {
    const c = card(before, after);
    expect(undo.apply(c, { part: 0, hunk: 0 }).ok).toBe(true);
    expect(fs.readFileSync(at('README.md'), 'utf8')).toBe(before);
    fs.writeFileSync(at('README.md'), after.replace('\n', '!\n')); // a word of yours at the end of it, which the card may not show
    expect(undo.apply(c, { part: 0, hunk: 0 })).toEqual({ ok: false, why: 'changed' });
  });

  it('read once, is known again in what a command made of the file', () => {
    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir, stdio: 'pipe', env: { ...process.env, GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' } });
    const far = Array.from({ length: 20 }, (_, i) => `line ${i}\n`).join('');
    const [v0, v1, v2] = [`\t${para}a\n${far}end\n`, `\t${para}b\n${far}end\n`, `\t${para}b\n${far}END\n`];
    fs.writeFileSync(at('a.txt'), v0);
    git('init', '-q');
    git('config', 'core.autocrlf', 'false');
    git('add', '-A');
    git('commit', '-qm', 'one');
    const s = newState();
    applyEvents(s, [edited(dir, 'a.txt', v0, v1, 1000)]);
    applyVerdict(s, s.review[0].id, 'ok');
    fs.writeFileSync(at('a.txt'), v2);
    applyEvents(s, [{ t: 2000, k: 'tool', sid: 's', cwd: dir, tool: 'Bash', edits: shellEdits(dir, 60_000, Date.now(), 'node gen.js', 20_000) ?? [] }]);
    const [c] = s.review;
    expect(c.status).toBe('new');
    expect(cardDiff(c).filter((l) => l.type === 'add').map((l) => [l.text.slice(-3), !!l.seen])).toEqual([
      ['END', false],
      ['. b', true],
    ]);
  });

  it('says so when the one line of a new file is cut', () => {
    const write = (content: string) => {
      const s = newState();
      applyEvents(s, [edited(dir, 'data.json', null, content)]);
      const [card] = s.review;
      return [diffStats(cardDiff(card)).add, ...cardDiff(card).filter((l) => l.type === 'cut').map((l) => [l.text, l.no])];
    };
    const line = 'x'.repeat(30_000);
    expect(write(line)).toEqual([1, ['long', 1]]);
    expect(write(`${line}\n`)).toEqual([1, ['long', 1]]);
    expect(write(`${line}\ntwo\n`)).toEqual([2, ['', 1]]);
    expect(write('x'.repeat(20_000))).toEqual([1]);
    expect(write('line\n'.repeat(9000))).toEqual([9000, ['', 9000 - 4800]]);
    expect(write(`${'line\n'.repeat(4799)}lines\n`)).toEqual([4800]); // only the last line break does not fit
    expect(write(`${'line\n'.repeat(4800)}\n`)).toEqual([4801, ['', 1]]); // an empty line is a line
  });

  it('built again past what is shown of it, is new again', () => {
    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir, stdio: 'pipe', env: { ...process.env, GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' } });
    fs.writeFileSync(at('bundle.js'), `${'a'.repeat(100_000)}\n`);
    git('init', '-q');
    git('config', 'core.autocrlf', 'false');
    git('add', '-A');
    git('commit', '-qm', 'one');
    const s = newState();
    const build = (t: number, code: string) => {
      fs.writeFileSync(at('bundle.js'), code);
      applyEvents(s, [{ t, k: 'tool', sid: 's', cwd: dir, tool: 'Bash', edits: shellEdits(dir, 60_000, Date.now(), 'node build.js', 20_000) ?? [] }]);
      return cardDiff(s.review[0]).filter((l) => l.type === 'add').map((l) => !!l.seen);
    };
    expect(build(1000, `${'b'.repeat(100_000)}\n`)).toEqual([false]);
    applyVerdict(s, s.review[0].id, 'ok');
    expect(build(2000, `${'b'.repeat(50_000)}!${'b'.repeat(50_000)}\n`)).toEqual([false]);
    applyVerdict(s, s.review[0].id, 'ok');
    expect(build(3000, `${'b'.repeat(50_000)}!${'b'.repeat(50_000)}\n`)).toEqual([true]);
  });

  it('there can be hundreds of them, and one of a million characters', () => {
    const log = (lines: string[]) => {
      const start = performance.now();
      const cut = { add: 0, del: 0 };
      const patch = readPatch({ structuredPatch: [{ oldStart: 1, newStart: 1, lines }], asIs: true }, cut) as PatchHunk[];
      expect(performance.now() - start).toBeLessThan(1500);
      // The panel reads no line of the log longer than a megabyte (inLines in hook.ts).
      expect(JSON.stringify(patch).length).toBeLessThan(700_000);
      return patch[0];
    };
    const text = (i: number, end: string) => `${para}${i}${para}${end}`;
    const many = Array.from({ length: 400 }, (_, i) => i);
    const h = log([...many.map((i) => `-${text(i, 'old')}`), ...many.map((i) => `+${text(i, 'new')}`)]);
    expect(h.lines[799]).toMatch(/^\+… .+new$/);
    const some = Array.from({ length: 15 }, (_, i) => i);
    const huge = (i: number, end: string) => `${i}${'x'.repeat(1_000_000)}${end}`;
    expect(log([...some.map((i) => `-${huge(i, 'old')}`), ...some.map((i) => `+${huge(i, 'new')}`)]).lines[29]).toMatch(/^\+… x+new$/);
  });
});
