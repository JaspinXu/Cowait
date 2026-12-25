/** Taking a change back on disk (src/undo.ts): exactly, or not at all. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { structuredPatch } from 'diff';
import { linesOf, textDigest, type IEvent, type PatchHunk } from '../src/events.js';
import { cardDiff } from '../src/engine/diff.js';
import { applyVerdict } from '../src/engine/economy.js';
import { applyEvents } from '../src/engine/reducer.js';
import { newState, normalizeState, type ReviewCard } from '../src/engine/state.js';
import { readNewEvents } from '../src/engine/store.js';
import { normPath } from '../src/paths.js';
import { shellEdits, withPatch } from '../src/shelledits.js';
import { dropChange, nameOf, undo, without, type HunkRef, type Undone } from '../src/undo.js';
import { hookReply } from '../src/hook.js';
import { undoText } from '../src/feedback.js';
import { claudeCode, edited, readEvents, tempHome } from './helpers.js';

let dir = '';
beforeEach(() => {
  tempHome();
  dir = fs.mkdtempSync(path.join(process.env.COWAIT_HOME!, 'project-'));
});
const at = (name: string) => path.join(dir, name);
const read = (name: string) => fs.readFileSync(at(name), 'utf8');
/** Your commits, that is: from long ago, or a command that runs next would seem to have made them (headBefore in shelledits.ts). */
const git = (...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'core.autocrlf=false', ...args], { cwd: dir, stdio: 'pipe', env: { ...process.env, GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' } });

/** The card a turn leaves that took a file through these versions. */
function cardFrom(name: string, versions: (string | null)[]): ReviewCard {
  const s = newState();
  applyEvents(s, versions.slice(1).map((after, i) => edited(dir, name, versions[i], after!, 1000 * i)));
  return s.review[0];
}

/** The same, with the file on disk. */
function claude(name: string, versions: (string | null)[]): ReviewCard {
  fs.writeFileSync(at(name), versions[versions.length - 1]!);
  return cardFrom(name, versions);
}

const numbered = (n: number, of = (i: number) => `line ${i}`) => Array.from({ length: n }, (_, i) => of(i + 1));
const text = (lines: string[], eol = '\n') => lines.map((l) => l + eol).join('');
const change = (lines: string[], at1: number, to: string) => lines.map((l, i) => (i === at1 - 1 ? to : l));

describe('a file put back as it was', () => {
  const go = 'package main\n\nfunc main() {\n\tif ok {\n\t\tfmt.Println("hello")\n\t}\n}\n';
  it.each([
    ['tabs, which Claude Code shows as spaces', go, go.replace('hello', 'hi')],
    ['Windows line breaks', 'one\r\ntwo\r\nthree\r\n', 'one\r\nTWO\r\nthree\r\n'],
    ['no line break at the end', 'alpha\nbeta\ngamma', 'alpha\nbeta\nGAMMA'],
    ['a line break added at the end', 'alpha\nbeta', 'alpha\nbeta\n'],
    ['lines after a last line without a break', 'alpha\nbeta', 'alpha\nbeta\ngamma\ndelta'],
    ['a line longer than the card shows', `a\n${'x'.repeat(900)}\nb\n`, 'a\nshort\nb\n'],
    ['escape characters', 'const red = "\u001b[31m";\nok\n', 'const red = "";\nok\n'],
    ['a byte order mark', '\ufeffone\ntwo\n', '\ufeffone\nTWO\n'],
    ['lines removed', text(numbered(20)), text(numbered(20).filter((_, i) => i < 5 || i > 9))],
    ['written whole', text(numbered(30)), text(numbered(30, (i) => `row ${i}`))],
    ['the same lines many times over', '}\n'.repeat(12), '}\n'.repeat(5) + 'x\n' + '}\n'.repeat(7)],
  ])('%s', (_, before, after) => {
    const card = claude('a.go', [before, after]);
    expect(undo.look(card).no).toBeNull();
    const r = undo.apply(card);
    expect(r.ok).toBe(true);
    expect(read('a.go')).toBe(before);
  });

  it('a byte order mark is no part of the first line on the card, and does not go missing', () => {
    const card = cardFrom('a.txt', ['\ufeffone\ntwo\n', '\ufeffONE\ntwo\n']);
    expect(card.patch![0].lines).toEqual(['-one', '+ONE', ' two']);
    // Taken out by the change: the card cannot show that, so it is not the one to undo it from.
    expect(cardFrom('a.txt', ['\ufeffone\ntwo\n', 'one\nTWO\n']).patch![0].exact).toBeUndefined();
  });

  it('both kinds of line break in one file', () => {
    expect(undo.apply(claude('a.txt', ['a\r\nb\nc\r\nd\r\n', 'a\r\nB\nc\r\nd\r\n'])).ok).toBe(true);
    expect(read('a.txt')).toBe('a\r\nb\nc\r\nd\r\n');
  });

  it('several edits, the later ones over the earlier', () => {
    const v0 = text(numbered(40));
    const v1 = text(change(numbered(40), 10, 'first'));
    const v2 = v1.replace('first', 'first, better').replace('line 30\n', '');
    const v3 = 'import x\n' + v2;
    expect(undo.apply(claude('a.ts', [v0, v1, v2, v3])).ok).toBe(true);
    expect(read('a.ts')).toBe(v0);
  });

  it('a file Claude created goes, and comes back', () => {
    const card = claude('new.ts', [null, 'one\ntwo\n', 'one\ntwo\nthree\n']);
    const r = undo.apply(card);
    expect(fs.existsSync(at('new.ts'))).toBe(false);
    expect(r.ok && undo.putBack(r.undone)).toBe('ok');
    expect(read('new.ts')).toBe('one\ntwo\nthree\n');
  });
});

describe('more than the log holds', () => {
  let home = '';
  beforeEach(() => (home = process.env.COWAIT_HOME!));
  /** Claude Code calls the hook once the file is written. */
  const hook = (payload: any, name: string, after: string) => {
    fs.writeFileSync(at(name), after);
    hookReply(JSON.stringify(payload)).delivered();
  };
  const card = (name: string) => {
    const s = newState();
    applyEvents(s, readEvents(home) as IEvent[]);
    return s.review.find((c) => path.basename(c.file) === name)!;
  };

  it('a file written over whole comes back from the copy the hook kept, with what came after it', () => {
    const v0 = text(numbered(2000, (i) => `\tline ${i}`), '\r\n');
    const v1 = 'export {};\r\nsecond\r\n';
    hook(claudeCode(dir, 'a.ts', v0, v1), 'a.ts', v1);
    hook(claudeCode(dir, 'a.ts', v1, 'export {};\r\nSECOND\r\n'), 'a.ts', 'export {};\r\nSECOND\r\n');
    const c = card('a.ts');
    expect(c.clip).toBeDefined();
    expect(undo.apply(c).ok).toBe(true);
    expect(read('a.ts')).toBe(v0);
  });

  it('unless it is not as Claude left it any more', () => {
    hook(claudeCode(dir, 'a.ts', text(numbered(600)), 'x\n'), 'a.ts', 'x\n');
    fs.writeFileSync(at('a.ts'), 'x\nmine\n');
    expect(undo.apply(card('a.ts'))).toEqual({ ok: false, why: 'changed' });
  });

  it('what Claude does to the file after that is a change of its own', () => {
    const v0 = text(numbered(600));
    const s = newState();
    let read1 = 0;
    const catchUp = () => {
      const all = readEvents(home) as IEvent[];
      applyEvents(s, all.slice(read1));
      read1 = all.length;
      return s.review[0];
    };
    hook(claudeCode(dir, 'a.ts', v0, 'short\n'), 'a.ts', 'short\n');
    expect(catchUp().whole).toBeDefined();
    expect(undo.apply(s.review[0]).ok).toBe(true);
    applyVerdict(s, s.review[0].id, 'flag', { undone: true });

    const v1 = v0.replace('line 30\n', 'thirty\n');
    hook(claudeCode(dir, 'a.ts', v0, v1), 'a.ts', v1);
    const c = catchUp();
    expect([s.review.length, c.status, c.undone, c.whole?.was, c.clip]).toEqual([1, 'new', undefined, undefined, undefined]);
    expect(undo.apply(c).ok).toBe(true);
    expect(read('a.ts')).toBe(v0);
  });

  it('a notebook, whose cells the file holds in another form', () => {
    const nb = (src: string) => JSON.stringify({ cells: [{ cell_type: 'code', source: [src] }], nbformat: 4 }, null, 1);
    const file = at('a.ipynb');
    const payload = {
      hook_event_name: 'PostToolUse',
      session_id: 's',
      cwd: dir,
      tool_name: 'NotebookEdit',
      tool_input: { notebook_path: file, cell_id: 'a', new_source: 'x = 2' },
      tool_response: { new_source: 'x = 2', old_source: 'x = 1', edit_mode: 'replace', cell_id: 'a', notebook_path: file, original_file: nb('x = 1'), updated_file: nb('x = 2') },
    };
    hook(payload, 'a.ipynb', nb('x = 2'));
    const c = card('a.ipynb');
    expect(c.hunks).toEqual([{ old: 'x = 1', new: 'x = 2' }]);
    expect(undo.look(c, { part: 0, hunk: 0 }).no).toBe('partial');
    expect(undo.apply(c).ok).toBe(true);
    expect(read('a.ipynb')).toBe(nb('x = 1'));
  });

  /** With no text to replace, Edit makes the file, or fills an empty one: its payload is the same. So is Write's (2.1.358). */
  const madeWith = (tool: string, name: string, body: string) => {
    const payload = claudeCode(dir, name, tool === 'Edit' ? '' : null, body);
    if (tool === 'Edit') {
      Object.assign(payload, { tool_name: 'Edit', tool_input: { file_path: at(name), old_string: '', new_string: body } });
      delete payload.tool_response.type;
    }
    hook(payload, name, body);
    return card(name);
  };

  it.each(['Edit', 'Write'])('a new file made with %s goes', (tool) => {
    expect(madeWith(tool, 'made.txt', 'hello').created).toBe(true);
    expect(undo.apply(card('made.txt')).ok).toBe(true);
    expect(fs.existsSync(at('made.txt'))).toBe(false);
  });

  it.each(['Edit', 'Write'])('one that was there, empty, before %s is empty again', (tool) => {
    git('init', '-q');
    fs.writeFileSync(at('__init__.py'), '');
    git('add', '.');
    git('commit', '-qm', 'x');
    const r = undo.apply(madeWith(tool, '__init__.py', 'import os\n'));
    expect(r.ok && r.after).toBe('');
    expect(read('__init__.py')).toBe('');
  });

  /** Codex's patch, and the file as the hook finds it. `later`: the hook runs that long after the file was made. */
  const codex = (patch: string, after: string, later = 0) => {
    fs.writeFileSync(at('a.ts'), after);
    const p = { hook_event_name: 'PostToolUse', session_id: 's', cwd: dir, tool_name: 'apply_patch', tool_input: { command: `*** Begin Patch\n${patch}\n*** End Patch` }, tool_response: 'ok' };
    hookReply(JSON.stringify(p), Date.now() + later, 'codex').delivered();
    const s = newState();
    applyEvents(s, (readEvents(home) as IEvent[]).slice(-1));
    return s.review[0];
  };

  it('an edit without line numbers (Codex): whole lines of the file, found once, with the ones around them', () => {
    const update = (patch: string, after: string) => codex(`*** Update File: a.ts\n${patch}`, after);
    expect(undo.apply(update('@@\n a\n-B\n+b\n c', 'a\nb\r\nc\n')).ok).toBe(true);
    expect(read('a.ts')).toBe('a\nB\nc\n');

    // "new" is not part of "renewed", nor of what you make of the line afterwards.
    const c = update('@@\n renewed\n-old\n+new', 'renewed\nnew\n');
    fs.writeFileSync(at('a.ts'), 'renewed\nnewer\n');
    expect(undo.apply(c)).toEqual({ ok: false, why: 'changed' });
    fs.writeFileSync(at('a.ts'), 'renewed\nnew\n');
    expect(undo.apply(c).ok).toBe(true);
    expect(read('a.ts')).toBe('renewed\nold\n');

    // There twice, or changed by a formatter before the hook could look: which lines it was is not known.
    expect(undo.look(update('@@\n-old\n+}', '}\n}\n')).no).toBe('partial');
    expect(undo.look(update('@@\n-old\n+new', 'New\n')).no).toBe('partial');
    // You saved the file before the hook could look, and the same line is in it somewhere else.
    expect(undo.look(update('@@ [prod]\n-mode=off\n+mode=on', '[prod]\nmode=mine\n[qa]\nmode=on\n')).no).toBe('partial');
  });

  it('a file Codex "added" stays: that can be one it wrote over, and then what it held is lost to us', () => {
    const add = '*** Add File: a.ts\n+one\n+two';
    expect(codex(add, 'one\ntwo\n', 120_000).created).toBeUndefined(); // it is older than that
    const c = codex(add, 'one\ntwo\n');
    expect(c.created).toBe(true); // as far as anyone can tell
    expect(undo.apply(c)).toEqual({ ok: false, why: 'partial' });
    expect(read('a.ts')).toBe('one\ntwo\n');
  });

  it('a byte order mark someone else put in stays, or the change is not taken back', () => {
    const v0 = `title\n\titem\n${'line\n'.repeat(8)}x=old\n`;
    const v1 = v0.replace('\t', '  ').replace('old', 'new');
    const write = (before: string, after: string) => Object.assign(claudeCode(dir, 'a.txt', before, after), { tool_name: 'Write', tool_input: { file_path: at('a.txt'), content: after } });
    hook(write(v0, v1), 'a.txt', `\ufeff${v1}`);
    expect(undo.apply(card('a.txt')).ok).toBe(true);
    expect(read('a.txt')).toBe(`\ufeff${v0}`);
    // Too much for the log: it would have to come from a copy, and that has none.
    const long = (c: string) => Array.from({ length: 900 }, (_, i) => `${c} ${i}\n`).join('');
    const p = { ...write(long('a'), long('b')), session_id: 's2' };
    hook(p, 'a.txt', `\ufeff${long('b')}`);
    const s = newState();
    applyEvents(s, readEvents(home).slice(-1));
    expect(undo.apply(s.review[0])).toEqual({ ok: false, why: 'partial' });
    expect(read('a.txt')).toBe(`\ufeff${long('b')}`);
  });

  it('a file Claude made in another repository inside this one stays: whether that has it is not asked', () => {
    git('init', '-q');
    fs.mkdirSync(at('inner'));
    execFileSync('git', ['init', '-q'], { cwd: at('inner'), stdio: 'pipe' });
    const made = madeWith('Write', 'made.txt', 'hello\n');
    fs.renameSync(at('made.txt'), at('inner/made.txt'));
    expect(undo.apply({ ...made, file: at('inner/made.txt') })).toEqual({ ok: false, why: 'partial' });
    expect(read('inner/made.txt')).toBe('hello\n');
  });

  it('a file Claude made and you have committed since stays', () => {
    git('init', '-q');
    madeWith('Write', 'made.txt', 'hello\n');
    git('add', '.');
    git('commit', '-qm', 'x');
    expect(undo.apply(card('made.txt'))).toEqual({ ok: false, why: 'partial' });
    expect(read('made.txt')).toBe('hello\n');
  });

  it('a change Codex made under a heading is not looked for: the same lines can stand under another one', () => {
    const prod = (mode: string) => `[prod]\nname=app\nmode=${mode}\nport=80\n`;
    const dev = '[dev]\nname=app\nmode=on\nport=80\n';
    const update = (heading: string) => `*** Update File: a.ts\n${heading}\n name=app\n-mode=off\n+mode=on\n port=80`;
    for (const heading of ['@@ [prod]', '@@ [prod]\n@@', '@@ class A\n@@ def b']) {
      const c = codex(update(heading), prod('mine') + dev);
      expect(undo.apply(c)).toEqual({ ok: false, why: 'partial' });
    }
    expect(read('a.ts')).toBe(prod('mine') + dev);
    expect(undo.apply(codex(update('@@'), prod('on'))).ok).toBe(true);
    expect(read('a.ts')).toBe(prod('off'));
  });

  it('a tab turned into spaces is part of the change, though the patch passes over it', () => {
    const v0 = `version=1\n${'# words\n'.repeat(14)}deploy:\n\t@echo ok\n\t@echo done`; // no line break at the end
    const v1 = v0.replace('=1', '=2').replaceAll('\t', '  ');
    const write = (after: string) => Object.assign(claudeCode(dir, 'Makefile', v0, after), { tool_name: 'Write', tool_input: { file_path: at('Makefile'), content: after } });
    hook(write(v1), 'Makefile', v1);
    const c = card('Makefile');
    expect(c.clip).toBeUndefined();
    expect(c.patch!.map((h) => h.lines.filter((l) => l[0] !== ' '))).toEqual([
      ['-version=1', '+version=2'],
      ['-\t@echo ok', '-\t@echo done', '\\ No newline at end of file', '+  @echo ok', '+  @echo done', '\\ No newline at end of file'],
    ]);
    // Each can be taken back by itself, and both together.
    const one = undo.apply(c, { part: 0, hunk: 1 });
    expect(one).toMatchObject({ ok: true, line: 14 });
    expect(read('Makefile')).toBe(v0.replace('=1', '=2'));
    expect(undo.putBack((one as { undone: Undone }).undone)).toBe('ok');
    expect(undo.apply(c).ok).toBe(true);
    expect(read('Makefile')).toBe(v0);
  });

  it('so it is when that is all the edit did, the other way round, and with several of them', () => {
    const v0 = `def f(x):\n    if x:\n        g()\n    h()\n${'# words\n'.repeat(9)}  end\n`;
    const v1 = v0.replace('    if x', '\t\tif x').replace('  end', '\tend');
    hook(claudeCode(dir, 'a.py', v0, v1), 'a.py', v1);
    const c = card('a.py');
    expect(c.patch!.map((h) => h.lines.filter((l) => l[0] !== ' '))).toEqual([['-    if x:', '+\t\tif x:'], ['-  end', '+\tend']]);
    expect(undo.apply(c).ok).toBe(true);
    expect(read('a.py')).toBe(v0);
  });

  it('a whole file set in with spaces instead of tabs is more than the card shows, and it says so', () => {
    const v0 = Array.from({ length: 900 }, (_, i) => `\tline ${i}\n`).join('');
    const v1 = v0.replaceAll('\t', '  ').replace('line 5\n', 'five\n');
    hook(claudeCode(dir, 'a.txt', v0, v1), 'a.txt', v1);
    const c = card('a.txt');
    expect(c.clip).toEqual({ add: 894, del: 106 });
    expect(undo.apply(c).ok).toBe(true);
    expect(read('a.txt')).toBe(v0);
  });

  it('lines Claude Code takes out go with their line break, which its payload does not say', () => {
    const v0 = text(numbered(12));
    const v1 = v0.replace('line 6\n', '');
    const p = Object.assign(claudeCode(dir, 'a.txt', v0, v1), { tool_input: { file_path: at('a.txt'), old_string: 'line 6', new_string: '' } });
    hook(p, 'a.txt', v1);
    expect(undo.apply(card('a.txt')).ok).toBe(true);
    expect(read('a.txt')).toBe(v0);
  });

  it('an edit whose payload has the file but no patch is found in that, not in what you saved since', () => {
    const before = '[prod]\nmode=off\n[qa]\nmode=on\n';
    const p = { hook_event_name: 'PostToolUse', session_id: 's', cwd: dir, tool_name: 'Edit', tool_input: { file_path: at('a.ini'), old_string: 'mode=off', new_string: 'mode=on # now' }, tool_response: { filePath: at('a.ini'), originalFile: before } };
    hook(p, 'a.ini', '[prod]\nmode=mine\n[qa]\nmode=on # now\n');
    expect(undo.apply(card('a.ini'))).toEqual({ ok: false, why: 'partial' });
    hook({ ...p, session_id: 's2' }, 'a.ini', before.replace('off', 'on # now'));
    const s = newState();
    applyEvents(s, readEvents(home).slice(-1));
    expect(undo.apply(s.review[0]).ok).toBe(true);
    expect(read('a.ini')).toBe(before);
  });

  it('a file of more lines than a call takes arguments', () => {
    const v0 = 'a\n'.repeat(150_000) + 'old\n';
    const v1 = v0.replace('old', 'new');
    const p = claudeCode(dir, 'a.txt', 'a\na\na\nold\n', 'a\na\na\nnew\n');
    p.tool_response.structuredPatch[0].oldStart = p.tool_response.structuredPatch[0].newStart = 149_998;
    p.tool_response.originalFile = v0;
    hook(p, 'a.txt', v1);
    expect(undo.apply(card('a.txt')).ok).toBe(true);
    expect(read('a.txt') === v0).toBe(true);
  });

  it('a command that rewrote many files takes several lines in the log, and all of them are read', () => {
    git('init', '-q');
    const body = (c: string) => `${c.repeat(500)}\n`.repeat(120);
    const names = Array.from({ length: 32 }, (_, i) => `f${i}.txt`);
    for (const n of names) fs.writeFileSync(at(n), body('a'));
    git('add', '.');
    git('commit', '-qm', 'x');
    for (const n of names) fs.writeFileSync(at(n), body('b'));
    hookReply(JSON.stringify({ hook_event_name: 'PostToolUse', session_id: 's', cwd: dir, tool_name: 'Bash', tool_input: { command: 'node gen.js' }, tool_response: {}, duration_ms: 60_000 })).delivered();
    const s = newState();
    for (let r = readNewEvents({ offset: 0, logHead: null }); r.events.length; r = readNewEvents(r)) applyEvents(s, r.events);
    expect(s.review.length).toBe(32);
    expect(undo.apply(s.review[31]).ok).toBe(true);
  });

  it('nothing is noted of a file someone else wrote to before the hook could look', () => {
    const v0 = text(numbered(600));
    hook(claudeCode(dir, 'a.ts', v0, 'x\n'), 'a.ts', 'mine\n');
    expect(card('a.ts').whole).toBeUndefined();
    expect(undo.apply(card('a.ts'))).toEqual({ ok: false, why: 'partial' });
    expect(read('a.ts')).toBe('mine\n');
  });
});

describe('left alone', () => {
  const block = (name: string, timeout: number) => `server ${name} {\n  # limits\n  retries 3\n  timeout ${timeout}\n  # end\n  log on\n}\n`;
  const long = 'x'.repeat(450);
  it.each<[string, string | null, string, string]>([
    ['on the line itself', 'a\nb\nc\n', 'a\nB\nc\n', 'a\nB, but mine\nc\n'],
    ['far away from it', text(numbered(40)), text(change(numbered(40), 20, 'changed')), text(change(numbered(40), 20, 'changed')) + 'mine\n'],
    ['in its indentation only', 'if x:\n\tvalue = 1\n', 'if x:\n\tvalue = 2\n', 'if x:\n  value = 2\n'], // a tab is shown as two spaces
    ['in its line breaks only', 'a\nb\n', 'a\nB\n', 'a\r\nB\r\n'],
    ['in the line break at the end only', 'a\nb\n', 'a\nB\n', 'a\nB'],
    ['with a byte order mark', 'a\nb\n', 'a\nB\n', '\ufeffa\nB\n'],
    ['a file Claude created', null, 'one\ntwo\n', 'one\ntwo\nmine\n'],
    ['past where the card shows it', null, 'x\n'.repeat(2100) + 'theirs\n', 'x\n'.repeat(2100) + 'mine\n'],
    ['past where the card cuts the line off', 'old\n', `${long}theirs\n`, `${long}mine\n`],
    // `git apply -R` takes this one for the change, and undoes it in the copy you made.
    ['its section copied, and your own put in its place', block('a', 30) + block('b', 60), block('a', 60) + block('b', 60), block('a', 45) + block('a', 60) + block('b', 60)],
  ])('once you have changed the file: %s', (_, before, after, mine) => {
    const card = claude('a.txt', [before, after]);
    fs.writeFileSync(at('a.txt'), mine);
    for (const pick of [undefined, { part: 0, hunk: 0 }]) expect(undo.apply(card, pick)).toEqual({ ok: false, why: 'changed' });
    expect(read('a.txt')).toBe(mine);
    fs.writeFileSync(at('a.txt'), after); // just as it was again
    expect(undo.apply(card).ok).toBe(true);
  });

  it('when you wrote to it between two of the edits', () => {
    const [v0, v1] = [text(numbered(40)), text(change(numbered(40), 5, 'five'))];
    const mine = v1 + 'mine\n';
    const v2 = mine.replace('line 30\n', 'thirty\n');
    const s = newState();
    applyEvents(s, [edited(dir, 'a.ts', v0, v1, 1), edited(dir, 'a.ts', mine, v2, 2)]);
    fs.writeFileSync(at('a.ts'), v2);
    const [card] = s.review;
    expect(undo.apply(card)).toEqual({ ok: false, why: 'changed' });
    expect(undo.apply(card, { part: 0, hunk: 0 })).toEqual({ ok: false, why: 'changed' });
    expect(undo.apply(card, { part: 1, hunk: 0 }).ok).toBe(true); // that one is the last, and as it was made
    expect(read('a.ts')).toBe(mine);
  });

  it('when the name the card shows is not the name the file has', () => {
    const [odd, other] = ['memo\u2028x.txt', 'memo\u2047x.txt'];
    fs.writeFileSync(at(other), 'new\n');
    const card = claude(odd, ['old\n', 'new\n']);
    expect(path.basename(card.file)).toBe(other);
    expect(undo.apply(card)).toEqual({ ok: false, why: 'partial' });
    expect(read(other)).toBe('new\n');
  });

  it('when no line break is left to tell which kind the file had', () => {
    for (const eol of ['\n', '\r\n']) expect(undo.look(claude('a.ts', [`one${eol}two${eol}`, ''])).no).toBe('partial');
  });

  it('when the file is gone, or in another encoding', () => {
    const card = claude('a.ts', ['a\nb\n', 'a\nB\n']);
    fs.rmSync(at('a.ts'));
    expect(undo.apply(card)).toEqual({ ok: false, why: 'gone' });
    fs.writeFileSync(at('a.ts'), Buffer.from([0x61, 0x0a, 0x42, 0x0a, 0xc4, 0xe3, 0x0a])); // GBK
    expect(undo.apply(card)).toEqual({ ok: false, why: 'changed' });
  });

  it('when the card does not hold the change whole', () => {
    const long = claude('a.ts', [text(numbered(600)), text(numbered(600, (i) => `row ${i}`))]);
    expect(long.clip).toBeDefined();
    expect(undo.look(long).no).toBe('partial');
    // Logged by 1.5: whether the removed lines had tabs is not known.
    const old = claude('b.go', ['\ta\n\tb\n', '\ta\n\tB\n']);
    for (const h of old.patch!) delete h.exact;
    expect(undo.look(old).no).toBe('partial');
  });

  it('copies are kept while there is room for them, the newest first', () => {
    const folder = path.join(process.env.COWAIT_HOME!, 'undone');
    fs.mkdirSync(folder, { recursive: true });
    const old = ['1000-aaaa-a.txt', '2000-bbbb-b.txt'].map((f) => path.join(folder, f));
    for (const f of old) {
      fs.writeFileSync(f, '');
      fs.truncateSync(f, 60 << 20);
    }
    expect(undo.apply(claude('a.ts', ['a\nb\n', 'a\nB\n'])).ok).toBe(true);
    expect(old.map((f) => fs.existsSync(f))).toEqual([false, true]);
  });

  it('and what the file held is kept until it can go back', () => {
    const card = claude('a.ts', ['a\nb\n', 'a\nB\n']);
    const r = undo.apply(card);
    if (!r.ok) throw new Error('not undone');
    expect(fs.readFileSync(r.undone.copy, 'utf8')).toBe('a\nB\n');
    fs.writeFileSync(at('a.ts'), 'mine\n');
    expect(undo.putBack(r.undone)).toBe('changed');
    expect(read('a.ts')).toBe('mine\n');
    expect(fs.existsSync(r.undone.copy)).toBe(true);
  });

  it('nor does a copy go back that is not what the file held any more', () => {
    const r = undo.apply(claude('a.ts', ['a\nb\n', 'a\nB\n']));
    if (!r.ok) throw new Error('not undone');
    fs.appendFileSync(r.undone.copy, 'tried something\n');
    expect(undo.putBack(r.undone)).toBe('changed');
    expect(read('a.ts')).toBe('a\nb\n');
  });
});

describe('one change of several', () => {
  const v0 = text(numbered(60));
  const v1 = text(change(change(['added', ...numbered(60)], 21, 'twenty'), 51, 'fifty'));

  it('goes alone; the others stay, and their line numbers follow', () => {
    const card = claude('a.ts', [v0, v1]);
    expect(card.patch!.map((h) => h.newStart)).toEqual([1, 18, 48]);
    const r = undo.apply(card, { part: 0, hunk: 0 });
    expect(r.ok).toBe(true);
    expect(read('a.ts')).toBe(text(change(change(numbered(60), 20, 'twenty'), 50, 'fifty')));
    expect(r.ok && dropChange(card, { part: 0, hunk: 0 }, { before: r.before, after: r.after! })).toBe(true);
    expect(card.patch!.map((h) => h.newStart)).toEqual([17, 47]);
    expect(undo.apply(card).ok).toBe(true); // and the rest
    expect(read('a.ts')).toBe(v0);
  });

  it('the first edit of two: the second moves up on the card', () => {
    const mid = v0.replace('line 5\n', 'five\n');
    const card = claude('a.ts', [v0, mid, mid.replace('line 40\n', 'forty\n')]);
    const r = undo.apply(card, { part: 0, hunk: 0 });
    expect(r.ok && dropChange(card, { part: 0, hunk: 0 }, { before: r.before, after: r.after! })).toBe(true);
    expect(card.more).toBeUndefined();
    expect(card.patch![0].lines).toContain('+forty');
    const last = undo.apply(card, { part: 0, hunk: 0 });
    expect(last.ok && dropChange(card, { part: 0, hunk: 0 }, { before: last.before, after: last.after! })).toBe(false);
    expect(read('a.ts')).toBe(v0);
  });

  it('not when a later one changed something right next to it: they go together', () => {
    const lines = numbered(20);
    const mid = change(lines, 10, 'ten');
    for (const [no, ok] of [[6, true], [7, false], [10, false], [13, false], [14, true]] as const) {
      const card = claude('a.ts', [text(lines), text(mid), text(change(mid, no, 'later'))]);
      expect([no, undo.look(card, { part: 0, hunk: 0 }).no]).toEqual([no, ok ? null : 'changed']);
      expect(undo.look(card).no).toBeNull();
    }
  });
});

describe('which one it was, for Claude', () => {
  const told = (before: string[], after: string[]) => nameOf(cardFrom('a.ts', [text(before), text(after)]).patch![0]);
  it('says all of it: what was added, and what was taken out with nothing in its place', () => {
    const v = numbered(12);
    expect(told(v, change(v, 5, 'five'))).toBe('line 5, `five`');
    expect(told(v, v.filter((l) => l !== 'line 5'))).toBe('line 5, where `line 5` was removed');
    expect(told(v, v.filter((l) => !/ [567]$/.test(l)))).toBe('line 5, where 3 lines from `line 5` on were removed');
    expect(told(v, change(v, 7, 'seven').filter((l) => l !== 'line 4'))).toBe('line 6, `seven`, and line 4, where `line 4` was removed');
    expect(told(v, [...v.slice(0, 5), 'a', 'b', ...v.slice(5)])).toBe('lines 6–7, from `a` on');
  });
});

describe('written to while it is being undone', () => {
  afterEach(() => vi.restoreAllMocks());

  it('is left alone, and no copy stays behind', () => {
    const card = claude('a.ts', ['old\n', 'new\n']);
    const write = fs.writeFileSync;
    vi.spyOn(fs, 'writeFileSync').mockImplementation((...args: Parameters<typeof fs.writeFileSync>) => {
      write(...args);
      if (path.dirname(String(args[0])).endsWith('undone')) write(at('a.ts'), 'new\nmine\n');
    });
    expect(undo.apply(card)).toEqual({ ok: false, why: 'changed' });
    expect(read('a.ts')).toBe('new\nmine\n');
    expect(fs.readdirSync(path.join(process.env.COWAIT_HOME!, 'undone'))).toEqual([]);
  });
});

describe('what a command changed', () => {
  const changes = (card: ReviewCard) => [card, ...(card.more ?? [])].map((e) => e.patch!.map((h) => h.lines.filter((l) => /^[+-]/.test(l))));
  /** A command that wrote these files, as the hook logs it. */
  const command = (t: number, files: Record<string, string | Buffer>): IEvent => {
    for (const [f, body] of Object.entries(files)) fs.writeFileSync(at(f), body);
    return { t, k: 'tool', sid: 's', cwd: dir, tool: 'Bash', edits: shellEdits(dir, 60_000, Date.now(), 'node gen.js', 20_000) ?? [] };
  };
  const cardOf = (events: IEvent[], name: string) => {
    const s = newState();
    applyEvents(s, JSON.parse(JSON.stringify(events)));
    return s.review.find((c) => path.basename(c.file) === name)!;
  };
  /** Claude Code's Write, which leaves LF: its payload says nothing of the CRLF that was there. */
  const written = (name: string, was: string, now: string): ReviewCard => {
    const p = Object.assign(claudeCode(dir, name, was, now), { tool_name: 'Write', tool_input: { file_path: at(name), content: now } });
    fs.writeFileSync(at(name), now);
    hookReply(JSON.stringify(p)).delivered();
    return cardOf((readEvents(process.env.COWAIT_HOME!) as IEvent[]).slice(-1), name);
  };

  it('goes back to the last commit, lockfiles and pictures too', () => {
    git('init', '-q');
    git('config', 'core.autocrlf', 'false');
    const lock = text(numbered(3000));
    const icon = Buffer.from([0x89, 0x50, 0, 1, 2, 3]);
    fs.writeFileSync(at('a.go'), 'func a() {\n\treturn\n}\n');
    fs.writeFileSync(at('lock.json'), lock);
    fs.writeFileSync(at('icon.png'), icon);
    fs.writeFileSync(at('zeros.dat'), Buffer.from([1, 0])); // reads as text, and ends like nothing a text has
    git('add', '-A');
    git('commit', '-qm', 'one');
    const e = command(Date.now(), { 'a.go': 'func a() {\n\tpanic(1)\n}\n', 'lock.json': text(numbered(3000, (i) => `new ${i}`)), 'icon.png': Buffer.from([0x89, 0x50, 0, 9]), 'zeros.dat': Buffer.alloc(9), 'made.bin': Buffer.from([0, 1, 2]) });
    for (const name of ['a.go', 'lock.json', 'icon.png', 'zeros.dat']) expect([name, undo.apply(cardOf([e], name)).ok]).toEqual([name, true]);
    expect(read('a.go')).toBe('func a() {\n\treturn\n}\n');
    expect(read('lock.json')).toBe(lock);
    expect(fs.readFileSync(at('icon.png'))).toEqual(icon);
    expect([...fs.readFileSync(at('zeros.dat'))]).toEqual([1, 0]);
  });

  it('a file git does not know is never the one to go: it may have been yours', () => {
    git('init', '-q');
    const born = Date.now();
    fs.writeFileSync(at('personal.txt'), 'private work\ngenerated\n');
    fs.writeFileSync(at('made.bin'), Buffer.from([0, 1, 2]));
    // Written to half a minute later, by a command that began after they were made, or before.
    for (const name of ['personal.txt', 'made.bin']) fs.utimesSync(at(name), new Date(born + 30_000), new Date(born + 30_000));
    const ran = (ms: number) => shellEdits(dir, ms, born + 60_000, 'node gen.js', 20_000)!;
    const [old, made] = [ran(40_000), ran(70_000)];
    expect(old.map((e) => e.created)).toEqual([undefined, undefined]);
    expect(made.map((e) => e.created)).toEqual([true, true]);
    expect(cardDiff(old.find((e) => e.patch)!)[0].text).toBe('@@ not in git @@');
    for (const edits of [old, made])
      for (const name of ['personal.txt', 'made.bin']) {
        const card = cardOf([{ t: born, k: 'tool', sid: 's', cwd: dir, tool: 'Bash', edits }], name);
        expect(undo.apply(card)).toEqual({ ok: false, why: 'partial' });
      }
    expect(read('personal.txt')).toBe('private work\ngenerated\n');
  });

  it('a file Claude made stays once a command went over it: what you wrote before or meanwhile looks like the command\'s', () => {
    git('init', '-q');
    const made = edited(dir, 'new.ini', null, 'name=app\n', 1000);
    const formatted = command(2000, { 'new.ini': 'name = app\nprivate=mine\n' });
    const again = edited(dir, 'new.ini', 'name = app\nprivate=mine\n', 'name = demo\nprivate=mine\n', 3000);
    for (const events of [[made, formatted], [made, formatted, again]]) {
      const card = cardOf(events, 'new.ini');
      expect([card.created, card.more?.length]).toEqual([true, events.length - 1]);
      if (events.length === 3) fs.writeFileSync(at('new.ini'), 'name = demo\nprivate=mine\n');
      expect(undo.apply(card)).toEqual({ ok: false, why: 'partial' });
      expect(read('new.ini')).toContain('private=mine');
    }
  });

  it('a picture you have put another in place of stays, whatever time it carries', () => {
    git('init', '-q');
    fs.writeFileSync(at('icon.png'), Buffer.from([0, 1, 2]));
    git('add', '-A');
    git('commit', '-qm', 'one');
    const card = cardOf([command(Date.now(), { 'icon.png': Buffer.from([0, 3, 4]) })], 'icon.png');
    const { atime, mtime } = fs.statSync(at('icon.png'));
    fs.writeFileSync(at('icon.png'), Buffer.from([0, 8, 9, 10]));
    fs.utimesSync(at('icon.png'), atime, mtime);
    expect(undo.apply(card)).toEqual({ ok: false, why: 'changed' });
    expect([...fs.readFileSync(at('icon.png'))]).toEqual([0, 8, 9, 10]);
  });

  it('a byte order mark it added goes, though no diff shows it', () => {
    git('init', '-q');
    git('config', 'core.autocrlf', 'false');
    fs.writeFileSync(at('run.sh'), '#!/bin/sh\necho hi\n');
    git('add', '-A');
    git('commit', '-qm', 'one');
    const card = cardOf([command(1, { 'run.sh': '\ufeff#!/bin/sh\necho hi\n' })], 'run.sh');
    expect(undo.apply(card)).toMatchObject({ ok: true, committed: true });
    expect(fs.readFileSync(at('run.sh')).subarray(0, 2).toString()).toBe('#!');
  });

  it('and it is still there, on the card too, when only what it did elsewhere is taken back', () => {
    git('init', '-q');
    git('config', 'core.autocrlf', 'false');
    const v = (theme: string) => `#!/bin/sh\n${text(numbered(12))}theme=${theme}\n`;
    fs.writeFileSync(at('run.sh'), v('old'));
    git('add', '-A');
    git('commit', '-qm', 'one');
    const card = cardOf([command(1, { 'run.sh': `\ufeff${v('new')}` })], 'run.sh');
    const r = undo.apply(card, { part: 0, hunk: 1 });
    expect(r.ok && dropChange(card, { part: 0, hunk: 1 }, { before: r.before, after: r.after! })).toBe(true);
    expect(changes(card)).toEqual([[['-#!/bin/sh', '+#!/bin/sh']]]);
    expect(undo.apply(card).ok).toBe(true); // and then goes too
    expect(read('run.sh')).toBe(v('old'));
  });

  it('an empty line is something too: put in, taken out again, and the rest undone, there is nothing left to look at', () => {
    const v = (gap: string, last: string) => `${text(numbered(5))}${gap}${text(numbered(12, (i) => `more ${i}`))}${last}\n`;
    fs.writeFileSync(at('a.txt'), v('', 'new'));
    const card = cardOf([edited(dir, 'a.txt', v('', 'old'), v('\n', 'old'), 1), edited(dir, 'a.txt', v('\n', 'old'), v('', 'new'), 2)], 'a.txt');
    const r = undo.apply(card, { part: 1, hunk: 1 });
    expect(r.ok && dropChange(card, { part: 1, hunk: 1 }, { before: r.before, after: r.after! })).toBe(false);
    expect(read('a.txt')).toBe(v('', 'old'));
  });

  it('a line of yours that an edit took out waits on, when the rest is back as committed', () => {
    git('init', '-q');
    git('config', 'core.autocrlf', 'false');
    const v = (theme: string, last = '') => `theme=${theme}\n${text(numbered(12))}${last}`;
    fs.writeFileSync(at('a.ini'), v('light'));
    git('add', '-A');
    git('commit', '-qm', 'one');
    const first = command(1, { 'a.ini': v('dim', 'safe=true\n') }); // the last line is yours
    const edit = edited(dir, 'a.ini', v('dim', 'safe=true\n'), v('dim'), 2);
    const card = cardOf([first, edit, command(3, { 'a.ini': v('dark') })], 'a.ini');
    expect(changes(card)).toEqual([[['-safe=true']], [['-theme=light', '+theme=dark']]]);
    const r = undo.apply(card, { part: 1, hunk: 0 });
    expect(r.ok && dropChange(card, { part: 1, hunk: 0 }, { before: r.before, after: r.after! })).toBe(true);
    expect(changes(card)).toEqual([[['-safe=true']]]);
    expect(read('a.ini')).toBe(v('light'));
  });

  it('so does one that an edit took out after all of a command, when what the command did goes back', () => {
    git('init', '-q');
    git('config', 'core.autocrlf', 'false');
    const v = (theme: string, last = '') => `theme=${theme}\n${text(numbered(12))}${last}`;
    fs.writeFileSync(at('a.ini'), v('light'));
    git('add', '-A');
    git('commit', '-qm', 'one');
    const ran = command(1, { 'a.ini': v('dark', 'safe=true\n') }); // the last line is yours
    fs.writeFileSync(at('a.ini'), v('dark'));
    const card = cardOf([ran, edited(dir, 'a.ini', v('dark', 'safe=true\n'), v('dark'), 2)], 'a.ini');
    const r = undo.apply(card, { part: 0, hunk: 0 });
    expect(r.ok && dropChange(card, { part: 0, hunk: 0 }, { before: r.before, after: r.after! })).toBe(true);
    expect(read('a.ini')).toBe(v('light')); // as committed, and yours is not back
    expect(changes(card)).toEqual([[['-safe=true']]]);
  });

  it('and one the second edit took out can still come back once the first is taken back', () => {
    const v = (theme: string, last = '') => `theme=${theme}\n${text(numbered(12))}${last}`;
    fs.writeFileSync(at('a.ini'), v('dark'));
    const card = cardOf([edited(dir, 'a.ini', v('light', 'safe=true\n'), v('dark', 'safe=true\n'), 1), edited(dir, 'a.ini', v('dark', 'safe=true\n'), v('dark'), 2)], 'a.ini');
    const r = undo.apply(card, { part: 0, hunk: 0 });
    expect(r.ok && dropChange(card, { part: 0, hunk: 0 }, { before: r.before, after: r.after! })).toBe(true);
    expect(changes(card)).toEqual([[['-safe=true']]]);
    expect(undo.apply(card).ok).toBe(true);
    expect(read('a.ini')).toBe(v('light', 'safe=true\n'));
  });

  it('a file with empty lines comes back right, however git is told to write those', () => {
    git('init', '-q');
    git('config', 'core.autocrlf', 'false');
    git('config', 'diff.suppressBlankEmpty', 'true');
    fs.writeFileSync(at('a.txt'), 'A\n\nB\n');
    git('add', '-A');
    git('commit', '-qm', 'one');
    expect(undo.apply(cardOf([command(1, { 'a.txt': 'A\n\n' })], 'a.txt')).ok).toBe(true);
    expect(read('a.txt')).toBe('A\n\nB\n');
  });

  it('in a large file, what an edit had changed is not shown twice', () => {
    git('init', '-q');
    git('config', 'core.autocrlf', 'false');
    const v = (a: string, b: string) => `${a}\n${'pad\n'.repeat(67_000)}${b}\n`;
    fs.writeFileSync(at('a.txt'), v('a', 'b'));
    git('add', '-A');
    git('commit', '-qm', 'one');
    const card = cardOf([edited(dir, 'a.txt', v('a', 'b'), v('A', 'b'), 1), command(2, { 'a.txt': v('A', 'B') })], 'a.txt');
    expect(changes(card)).toEqual([[['-a', '+A'], ['-b', '+B']]]);
    expect(undo.apply(card).ok).toBe(true);
    expect(read('a.txt')).toBe(v('a', 'b'));
  });

  it('what it committed itself can go back to the commit before', () => {
    git('init', '-q');
    git('config', 'core.autocrlf', 'false');
    fs.writeFileSync(at('a.txt'), 'one\n');
    git('add', '-A');
    git('commit', '-qm', 'one');
    fs.writeFileSync(at('a.txt'), 'two\n');
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qam', 'by the command'], { cwd: dir, stdio: 'pipe' });
    const card = cardOf([command(1, {})], 'a.txt');
    expect(changes(card)).toEqual([[['-one', '+two']]]);
    expect(undo.apply(card)).toMatchObject({ ok: true, committed: false, still: true });
    expect(read('a.txt')).toBe('one\n');
  });

  it('a file whose first commit it made does not go back to nothing: what it held before that is not known', () => {
    git('init', '-q');
    git('config', 'core.autocrlf', 'false');
    fs.writeFileSync(at('a.txt'), 'one\n');
    const commit = () => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'first'], { cwd: dir, stdio: 'pipe' });
    git('add', '-A');
    commit();
    fs.writeFileSync(at('a.txt'), 'two\n'); // and on after that: git has a version, but not one from before
    const card = cardOf([command(1, {})], 'a.txt');
    expect(changes(card)).toEqual([[['+two']]]);
    expect([card.committed, card.base]).toEqual([true, undefined]);
    expect(undo.apply(card)).toEqual({ ok: false, why: 'partial' });
    expect(read('a.txt')).toBe('two\n');
  });

  it('two commands with a commit between them: not back to the second when the card has both', () => {
    git('init', '-q');
    git('config', 'core.autocrlf', 'false');
    fs.writeFileSync(at('a.txt'), 'base\n');
    git('add', '-A');
    git('commit', '-qm', 'one');
    const first = command(1, { 'a.txt': 'middle\n' });
    git('commit', '-qam', 'two');
    const card = cardOf([first, command(2, { 'a.txt': 'line\n'.repeat(1000) })], 'a.txt');
    expect(card.more?.[0].clip).toBeDefined();
    expect(undo.apply(card)).toEqual({ ok: false, why: 'partial' });
  });

  it('line breaks a command changed come back too, which git does not show, or nothing is touched', () => {
    git('init', '-q');
    git('config', 'core.autocrlf', 'true');
    const was = 'a\r\nb\r\nc\r\nd\r\ne\r\nf\r\n';
    fs.writeFileSync(at('a.txt'), was);
    const commit = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir, stdio: 'pipe', env: { ...process.env, GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' } });
    commit('add', '.');
    commit('commit', '-qm', 'one');
    const formatted = was.replace(/\r/g, '').replace('b', 'B');
    const card = cardOf([command(1, { 'a.txt': formatted })], 'a.txt');
    const r = undo.apply(card);
    expect(r.ok && r.committed).toBe(true);
    expect(read('a.txt')).toBe(was);

    fs.writeFileSync(at('a.txt'), formatted);
    commit('add', '.'); // and now its index says how long the new version is
    expect(undo.apply(card)).toEqual({ ok: false, why: 'partial' });
    expect(read('a.txt')).toBe(formatted);
  });

  it('comes back with the line breaks the file had on disk, whatever git would check out', () => {
    git('init', '-q');
    git('config', 'core.autocrlf', 'true');
    const lf = '#!/bin/sh\n' + text(numbered(20));
    fs.writeFileSync(at('.gitattributes'), '');
    fs.writeFileSync(at('unix.sh'), lf);
    fs.writeFileSync(at('win.txt'), lf.replace(/\n/g, '\r\n'));
    fs.writeFileSync(at('lock.json'), text(numbered(3000)));
    execFileSync('git', ['-c', 'core.safecrlf=false', 'add', '.'], { cwd: dir, stdio: 'pipe' });
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'one'], { cwd: dir, stdio: 'pipe', env: { ...process.env, GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' } });
    for (const [name, was] of [
      ['unix.sh', lf],
      ['win.txt', lf.replace(/\n/g, '\r\n')],
    ]) {
      expect(undo.apply(written(name, was, 'all new\n')).ok).toBe(true);
      expect(read(name) === was, name).toBe(true);
    }
    expect(undo.apply(cardOf([command(1, { 'lock.json': text(numbered(3000, (i) => `v2 ${i}`)) })], 'lock.json')).ok).toBe(true);
    expect(read('lock.json') === text(numbered(3000))).toBe(true);
  });

  it('with autocrlf=input too, where git itself would leave LF; not when nothing says which it was', () => {
    git('init', '-q');
    git('config', 'core.autocrlf', 'input');
    const was = 'a\r\nb\r\n';
    for (const f of ['a.txt', 'b.txt', 'c.txt']) fs.writeFileSync(at(f), was);
    const commit = (...args: string[]) => execFileSync('git', ['-c', 'core.safecrlf=false', '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir, stdio: 'pipe', env: { ...process.env, GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' } });
    commit('add', '.');
    commit('commit', '-qm', 'one');
    expect(undo.apply(cardOf([command(1, { 'a.txt': 'a\nB\n' })], 'a.txt')).ok).toBe(true);
    expect(read('a.txt')).toBe(was);
    expect(undo.apply(written('b.txt', was, 'a\nB\n')).ok).toBe(true);
    expect(read('b.txt')).toBe(was);
    const card = cardOf([command(2, { 'c.txt': 'a\nB\n' })], 'c.txt');
    commit('add', '.'); // its index has the new version now
    expect(undo.apply(card)).toEqual({ ok: false, why: 'partial' });
  });

  it('line breaks you have changed all over the file stay: then it is not taken back here', () => {
    git('init', '-q');
    git('config', 'core.autocrlf', 'false');
    const v0 = text(numbered(9));
    fs.writeFileSync(at('a.txt'), v0);
    git('add', '.');
    git('commit', '-qm', 'one');
    const v1 = v0.replace('line 5', 'five');
    const card = cardOf([command(1, { 'a.txt': v1 })], 'a.txt');
    const mine = v1.replace(/\n/g, '\r\n');
    fs.writeFileSync(at('a.txt'), mine);
    expect(undo.apply(card)).toEqual({ ok: false, why: 'changed' });
    expect(read('a.txt')).toBe(mine);
  });

  it('is not called the last commit when it was committed since', () => {
    git('init', '-q');
    git('config', 'core.autocrlf', 'false');
    fs.writeFileSync(at('a.ts'), 'A\n');
    git('add', '.');
    git('commit', '-qm', 'a');
    const first = command(1, { 'a.ts': 'B\n' });
    const c = cardOf([first], 'a.ts');
    const both = () => [undo.look(c).commit, undo.look(c, { part: 0, hunk: 0 }).commit];
    expect(both()).toEqual([true, true]);
    git('commit', '-qam', 'b');
    expect(both()).toEqual([false, false]);
    const r = undo.apply(cardOf([first, command(2, { 'a.ts': 'C\n' })], 'a.ts'));
    expect([r.ok && r.committed, read('a.ts')]).toEqual([false, 'A\n']);
    expect(undoText({ did: 'done', commit: r.ok && r.committed })).not.toContain('last commit');
  });

  it('a file Claude wrote over, with other line breaks than the last commit: they can have been yours', () => {
    git('init', '-q');
    git('config', 'core.autocrlf', 'false');
    fs.writeFileSync(at('a.txt'), 'one\r\ntwo\r\n');
    git('add', '-A');
    git('commit', '-qm', 'one');
    // What the hook is told is the same whether the file was CRLF until then, or you had turned it into LF.
    expect(undo.apply(written('a.txt', 'one\r\ntwo\r\n', 'one\nTWO\n'))).toEqual({ ok: false, why: 'partial' });
    expect(read('a.txt')).toBe('one\nTWO\n');
    expect(undo.apply(written('a.txt', 'one\r\ntwo\r\n', 'one\r\nTWO\r\n')).ok).toBe(true);
    expect(read('a.txt')).toBe('one\r\ntwo\r\n');
  });

  it('a lockfile written again since stays as it is', () => {
    git('init', '-q');
    fs.writeFileSync(at('lock.json'), text(numbered(3000)));
    git('add', '-A');
    git('commit', '-qm', 'one');
    const card = cardOf([command(Date.now(), { 'lock.json': text(numbered(3000, (i) => `new ${i}`)) })], 'lock.json');
    fs.writeFileSync(at('lock.json'), 'mine\n');
    fs.utimesSync(at('lock.json'), new Date(), new Date(Date.now() + 5000));
    expect(undo.apply(card)).toEqual({ ok: false, why: 'changed' });
    expect(read('lock.json')).toBe('mine\n');
  });

  it('written again with nothing new in it, you are not asked again; with something new, that comes first', () => {
    git('init', '-q');
    const v0 = text(numbered(40));
    const v1 = v0.replace('line 5\n', 'five\n');
    fs.writeFileSync(at('a.ts'), v0);
    git('add', '-A');
    git('commit', '-qm', 'one');
    const s = newState();
    const ran = (body: string, t: number) => {
      const e = command(t, { 'a.ts': body }) as Extract<IEvent, { k: 'tool' }>;
      e.edits![0].mtime = t; // each run is a later one, however fast this test is
      applyEvents(s, JSON.parse(JSON.stringify([e])));
      return s.review[0];
    };
    ran(v1, 1000);
    applyVerdict(s, s.review[0].id, 'ok');
    const same = ran(v1, 2000);
    expect([same.status, same.more]).toEqual(['ok', undefined]);
    const card = ran(v1.replace('line 30\n', 'thirty\n'), 3000);
    expect(card.status).toBe('new');
    expect(cardDiff(card).flatMap((l) => (l.type === 'add' ? [[l.text, !!l.seen]] : []))).toEqual([
      ['thirty', false],
      ['five', true],
    ]);
  });

  it('is not what the panel wrote while the command ran', () => {
    git('init', '-q');
    fs.writeFileSync(at('a.ts'), 'a\n');
    git('add', '-A');
    git('commit', '-qm', 'one');
    const e = command(1000, { 'a.ts': 'b\n' }) as Extract<IEvent, { k: 'tool' }>;
    const s = normalizeState({ ...newState(), wrote: undefined }); // as an older version saved it
    s.wrote[normPath(at('a.ts'))] = { now: e.edits![0].whole!.now, mtime: e.edits![0].mtime! };
    applyEvents(s, [e]);
    expect(s.review).toEqual([]);
    // The same again, but written since: somebody had taken it out, and this command put it back.
    const later = structuredClone(s);
    applyEvents(later, [{ ...e, edits: [{ ...e.edits![0], mtime: e.edits![0].mtime! + 5000 }] }]);
    expect(later.review).toHaveLength(1);
    // Another program's work, however soon after.
    applyEvents(s, [command(2000, { 'a.ts': 'c\n' })]);
    expect(s.review).toHaveLength(1);
    // And from then on, what the panel once wrote is a change like any other.
    applyVerdict(s, s.review[0].id, 'ok');
    applyEvents(s, [{ ...e, t: 3000 }]);
    expect(s.review[0].status).toBe('new');
  });

  it('is a change when it brings back what you took out, or what an edit had undone since you read it', () => {
    git('init', '-q');
    git('config', 'core.autocrlf', 'false');
    const file = (one: number, three: number) => `one=${one}\n${text(numbered(9))}three=${three}\n`;
    fs.writeFileSync(at('a.ini'), file(0, 0));
    git('add', '-A');
    git('commit', '-qm', 'one');
    const edit = (t: number, from: string, to: string) => {
      fs.writeFileSync(at('a.ini'), to);
      return edited(dir, 'a.ini', from, to, t);
    };
    const s = newState();
    applyEvents(s, [edit(1000, file(0, 0), file(1, 0)), edit(2000, file(1, 0), file(1, 1))]);
    const [c] = s.review;
    const r = undo.apply(c, { part: 0, hunk: 0 });
    expect(r.ok && dropChange(c, { part: 0, hunk: 0 }, { before: r.before, after: r.after! })).toBe(true);
    applyVerdict(s, c.id, 'ok');
    applyEvents(s, [command(Date.now(), { 'a.ini': file(0, 1) })]); // only saved again
    expect(c.status).toBe('ok');
    applyEvents(s, [command(Date.now() + 1, { 'a.ini': file(1, 1) })]);
    expect(c.status).toBe('new');
    expect(cardDiff(c).flatMap((l) => (l.type === 'add' && !l.seen ? [l.text] : []))).toEqual(['one=1']);

    const s2 = newState();
    applyEvents(s2, [edit(1000, file(0, 0), file(1, 0))]);
    applyVerdict(s2, s2.review[0].id, 'ok');
    applyEvents(s2, [edit(2000, file(1, 0), file(0, 0))]);
    applyVerdict(s2, s2.review[0].id, 'ok');
    applyEvents(s2, [command(Date.now(), { 'a.ini': file(1, 0) })]);
    expect(s2.review[0].status).toBe('new');
  });

  it('is not a change when it only saved again what an edit had left', () => {
    git('init', '-q');
    fs.writeFileSync(at('a.ts'), 'a\nb\n');
    git('add', '-A');
    git('commit', '-qm', 'one');
    const edit = edited(dir, 'a.ts', 'a\nb\n', 'a\nB\n', 1000);
    // Something else each time: another word, the line breaks, a byte order mark.
    for (const [now, kind] of [['a\nB\n', 'edit'], ['a\nB!\n', 'shell'], ['a\r\nB\r\n', 'shell'], ['\ufeffa\nB\n', 'shell']] as const)
      expect([now, cardOf([edit, command(2000, { 'a.ts': now })], 'a.ts').kind]).toEqual([now, kind]);
  });

  it('the same lines somewhere else, or the end of a long one, are not what you have read', () => {
    git('init', '-q');
    git('config', 'core.autocrlf', 'false');
    const block = (name: string, allow: boolean) => `[${name}]\na\nb\nc\nallow=${allow}\nd\ne\nf\n`;
    const files = (dev: boolean, prod: boolean, end: string) => ({ 'a.ini': block('dev', dev) + block('prod', prod), 'long.txt': `${'x'.repeat(420)}${end}\n` });
    for (const [f, body] of Object.entries(files(false, false, ''))) fs.writeFileSync(at(f), body);
    git('add', '-A');
    git('commit', '-qm', 'one');
    const s = newState();
    applyEvents(s, [command(1000, files(true, false, 'safe'))]);
    for (const c of s.review) applyVerdict(s, c.id, 'ok');
    applyEvents(s, [command(2000, files(false, true, 'not looked at'))]);
    expect(s.review.map((c) => c.status)).toEqual(['new', 'new']);
    const prod = s.review.find((c) => c.file.endsWith('ini'))!;
    expect(cardDiff(prod).filter((l) => l.type === 'add' && !l.seen).map((l) => l.no)).toEqual([13]);
  });

  it('what you have read of an edit is known again further down the file', () => {
    git('init', '-q');
    git('config', 'core.autocrlf', 'false');
    const v0 = text(numbered(120));
    fs.writeFileSync(at('a.ts'), v0);
    git('add', '-A');
    git('commit', '-qm', 'one');
    const v1 = v0.replace('line 50\n', 'fifty\nand\n');
    const v2 = v1.replace('line 90\n', 'ninety\n');
    const v3 = v2.replace('line 10\n', 'ten\nand\n');
    const s = newState();
    applyEvents(s, [v1, v2, v3].map((v, i) => edited(dir, 'a.ts', [v0, v1, v2][i], v, 1000 + i)));
    applyVerdict(s, s.review[0].id, 'ok');
    applyEvents(s, [command(Date.now(), { 'a.ts': v3.replace('line 110\n', 'new\n') })]);
    expect(cardDiff(s.review[0]).filter((l) => l.type === 'add' && !l.seen).map((l) => l.text)).toEqual(['new']);
  });

  /** An edit of Claude's in a file as committed, and then a command. */
  const editThenCommand = (v0: string, v1: string, v2: string) => {
    git('init', '-q');
    git('config', 'core.autocrlf', 'false');
    fs.writeFileSync(at('a.ts'), v0);
    git('add', '-A');
    git('commit', '-qm', 'one');
    return [edited(dir, 'a.ts', v0, v1, Date.now() - 60_000), command(Date.now(), { 'a.ts': v2 })];
  };

  it('after edits to a file as committed: it holds them, so the card shows them once, and each can go', () => {
    const v0 = text(numbered(40));
    const v1 = v0.replace('line 5\n', 'five( )\n');
    const v2 = v1.replace('five( )\n', 'five()\n').replace('line 30\n', 'thirty\n');
    const events = editThenCommand(v0, v1, v2);
    const card = cardOf(events, 'a.ts');
    expect([changes(card), card.folded]).toEqual([[[['-line 5', '+five()'], ['-line 30', '+thirty']]], 1]);
    const r = undo.apply(card, { part: 0, hunk: 0 });
    expect(r.ok && dropChange(card, { part: 0, hunk: 0 }, { before: r.before, after: r.after! })).toBe(true);
    expect(changes(card)).toEqual([[['-line 30', '+thirty']]]);

    fs.writeFileSync(at('a.ts'), v2);
    expect(undo.apply(cardOf(events, 'a.ts')).ok).toBe(true);
    expect(read('a.ts')).toBe(v0);
  });

  it('after an edit, and too much to log: from the commit, when that is what the edit found, and not over changes of yours', () => {
    const v0 = text(numbered(900));
    const v1 = v0.replace('line 5\n', 'five\n');
    const v2 = text(numbered(900, (i) => (i === 5 ? 'five' : `${i}`)));
    const events = editThenCommand(v0, v1, v2);
    expect(cardOf(events, 'a.ts').more?.[0].clip).toBeDefined();
    expect(undo.apply(cardOf(events, 'a.ts')).ok).toBe(true);
    expect(read('a.ts')).toBe(v0);

    const mine = v0.replace('line 9\n', 'mine\n');
    const card = cardOf([edited(dir, 'a.ts', mine, mine.replace('line 5\n', 'five\n'), 1000), command(Date.now(), { 'a.ts': v2.replace('9\n', 'mine\n') })], 'a.ts');
    expect(undo.apply(card)).toEqual({ ok: false, why: 'partial' });
  });

  it('after more edits than a card holds: it has all of them again', () => {
    const v = [text(numbered(40))];
    for (let i = 1; i <= 25; i++) v.push(v[i - 1].replace(`line ${i}\n`, `${i}!\n`));
    const [, last] = editThenCommand(v[0], v[0], v[25].replace('line 40\n', 'forty\n'));
    const s = newState();
    applyEvents(s, v.slice(1).map((now, i) => edited(dir, 'a.ts', v[i], now, 1000 + i)));
    expect([s.review[0].older, s.review[0].more?.length]).toEqual([5, 19]);
    applyEvents(s, [last]);
    expect([s.review[0].older, s.review[0].more]).toEqual([undefined, undefined]);
    expect(undo.apply(s.review[0]).ok).toBe(true);
    expect(read('a.ts')).toBe(v[0]);
  });

  it('after an edit that took out a line you had not committed: that is still told, git does not know of it', () => {
    const v0 = text(numbered(40));
    const mine = v0.replace('line 20\n', 'line 20\nmine\n');
    editThenCommand(v0, v0, v0);
    const v1 = v0.replace('line 5\n', 'five\n');
    const card = cardOf([edited(dir, 'a.ts', v0, v1, 1000), edited(dir, 'a.ts', mine.replace('line 5\n', 'five\n'), v1, 2000), command(Date.now(), { 'a.ts': v1.replace('line 35\n', '35\n') })], 'a.ts');
    expect(changes(card)).toEqual([[['-mine']], [['-line 5', '+five'], ['-line 35', '+35']]]);
  });

  it('an edit that was committed before it ran stays on the card when the same lines go from what the command did', () => {
    const v0 = text(numbered(40));
    const v1 = v0.replace('line 5\n', 'line 5\nadded\n');
    git('init', '-q');
    git('config', 'core.autocrlf', 'false');
    fs.writeFileSync(at('a.ts'), v1);
    git('add', '-A');
    git('commit', '-qm', 'with the edit');
    const card = cardOf([edited(dir, 'a.ts', v0, v1, 1000), command(Date.now(), { 'a.ts': v1.replace('line 30\n', 'line 30\nadded\n') })], 'a.ts');
    const r = undo.apply(card, { part: 1, hunk: 0 });
    expect(r.ok && dropChange(card, { part: 1, hunk: 0 }, { before: r.before, after: r.after! })).toBe(true);
    expect([read('a.ts') === v1, changes(card)]).toEqual([true, [[['+added']]]]);
    // And that one is where it was made, in the file as committed.
    expect(undo.apply(card).ok).toBe(true);
    expect(read('a.ts')).toBe(v0);
  });

  it('what an earlier command did stays on the card when a later one is taken back, though an edit has changed it since', () => {
    git('init', '-q');
    git('config', 'core.autocrlf', 'false');
    const v = (...mid: string[]) => text([...numbered(20), ...mid, ...numbered(20)]);
    const commit = (what: string) => (git('add', '-A'), git('commit', '-qm', what));
    fs.writeFileSync(at('a.txt'), v('yours'));
    commit('one');
    const events = [command(1, { 'a.txt': v('its') }), edited(dir, 'a.txt', v('its'), v('better'), 2)];
    fs.writeFileSync(at('a.txt'), `mine\n${v('better')}`);
    commit('two');
    events.push(command(3, { 'a.txt': `mine\n${v('better')}more\n` }));
    const card = cardOf(events, 'a.txt');
    expect(changes(card)).toEqual([[['-yours', '+its']], [['-its', '+better']], [['+more']]]);
    const r = undo.apply(card, { part: 2, hunk: 0 });
    expect(dropChange(card, { part: 2, hunk: 0 }, r as { before: string; after: string })).toBe(true);
    expect(changes(card)).toEqual([[['-yours', '+its']], [['-its', '+better']]]);
  });

  it('after what you had not committed: which of it was yours is not known', () => {
    const [v0, mine] = [text(numbered(40)), text(change(numbered(40), 35, 'mine'))];
    editThenCommand(v0, v0, v0);
    const v1 = mine.replace('line 5\n', 'five\n');
    const card = cardOf([edited(dir, 'a.ts', mine, v1, 1000), command(Date.now(), { 'a.ts': v1.replace('line 20\n', 'twenty\n') })], 'a.ts');
    expect(undo.apply(card)).toEqual({ ok: false, why: 'partial' });
    expect(undo.apply(card, { part: 1, hunk: 1 }).ok).toBe(true); // one part alone, as committed
    expect(read('a.ts')).toBe(v1);
  });

  it('one after another with an edit between them: the card knows the file as the last one left it', () => {
    git('init', '-q');
    git('config', 'core.autocrlf', 'false');
    const v = [text(numbered(40))];
    for (const no of [5, 15, 25]) v.push(v[v.length - 1].replace(`line ${no}\n`, `${no}!\n`));
    fs.writeFileSync(at('a.ts'), v[0]);
    git('add', '-A');
    git('commit', '-qm', 'one');
    const s = newState();
    applyEvents(s, [command(1000, { 'a.ts': v[1] }), edited(dir, 'a.ts', v[1], v[2], 2000), command(3000, { 'a.ts': v[3] })]);
    const [card] = s.review;
    expect(changes(card).map((e) => e.length)).toEqual([3]); // all there is by now
    applyVerdict(s, card.id, 'ok');
    applyEvents(s, [command(4000, { 'a.ts': v[3] })]); // only saved again
    expect(card.status).toBe('ok');
    applyEvents(s, [command(5000, { 'a.ts': v[2] })]); // part of it gone again
    expect([card.status, card.gone]).toEqual(['new', 1]);
    expect(undo.apply(card).ok).toBe(true);
    expect(read('a.ts')).toBe(v[0]);
  });
});

describe('any file, any edits', () => {
  // mulberry32: the same files every run.
  const rng = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
  const RUNS = Number(process.env.UNDO_RUNS) || 400;
  const choose = (r: () => number) => <T,>(xs: T[]): T => xs[Math.floor(r() * xs.length)];
  /** A paragraph with something else in one place: too long to show whole. */
  const paragraph = (r: () => number) => {
    const words = Array.from({ length: 90 }, (_, i) => `word${i}`);
    words[Math.floor(r() * 90)] = choose(r)(['', 'x', 'y y', '中文', 'z'.repeat(Math.floor(r() * 5000))]);
    return words.join(' ');
  };

  it('all of it comes back byte for byte, at once or one change after the other in any order', { timeout: 30_000 + RUNS * 40 }, () => {
    let undone = 0;
    for (let seed = 1; seed <= RUNS; seed++) {
      const r = rng(seed);
      const pick = choose(r);
      const eol = pick(['\n', '\n', '\r\n']);
      const bom = r() < 0.1 ? '\ufeff' : '';
      const some = () => pick(['', '}', '\t}', '\t\treturn x;', '  return x;', 'x = 1', `x = ${Math.floor(r() * 9)}`, '\u001b[0m', 'y'.repeat(500), '中文 注释', paragraph(r), `\t${paragraph(r)}`]);
      const end = pick(['', eol]);
      const whole = (lines: string[]) => bom + lines.join(eol) + (lines.length ? end : '');
      let lines = Array.from({ length: Math.floor(r() * 60) }, some);
      const versions = [whole(lines)];
      for (let k = 0; k < 1 + Math.floor(r() * 4); k++) {
        lines = [...lines];
        for (let n = 0; n < 1 + Math.floor(r() * 3); n++) lines.splice(Math.floor(r() * (lines.length + 1)), Math.floor(r() * 3), ...Array.from({ length: Math.floor(r() * 4) }, some));
        if (whole(lines) !== versions[versions.length - 1]) versions.push(whole(lines));
      }
      if (versions.length < 2) continue;
      const card = cardFrom('f.txt', versions);
      let now = versions[versions.length - 1];
      const all = without(now, card);
      if (typeof all === 'string') continue;
      undone++;
      expect(all.text, `seed ${seed}`).toBe(versions[0]);
      for (let left = now.includes('\n'); left; ) {
        const refs = [card, ...(card.more ?? [])].flatMap((e, part) => (e.patch ?? []).map((_, hunk): HunkRef => ({ part, hunk })));
        const ref = refs.sort(() => r() - 0.5).find((x) => typeof without(now, card, x) !== 'string');
        expect(ref, `seed ${seed}: the last one can always go`).toBeDefined();
        const next = without(now, card, ref) as { text: string };
        left = dropChange(card, ref!, { before: now, after: next.text });
        now = next.text;
        if (!now.includes('\n')) break; // nothing says any more which kind of line break it had
        expect(left ? without(now, card) : { text: now }, `seed ${seed}, one by one`).toEqual({ text: versions[0] });
      }
    }
    expect(undone / RUNS).toBeGreaterThan(0.9);
  });

  it('with commands, commits and your own changes in between, the card goes on showing all that is left of it', { timeout: 30_000 + RUNS * 40 }, () => {
    /** What the hook logs after a command: the file against the last commit. */
    const ran = (was: string[], now: string[], commit: number, t: number): IEvent => {
      const { hunks } = structuredPatch('', '', text(was), text(now), '', '', { context: 3 });
      const whole = { now: createHash('sha1').update(text(now)).digest('hex') };
      const e = withPatch({ file: at('f.txt'), kind: 'shell', mtime: t, whole, base: `commit ${commit}` }, hunks, linesOf(text(now)));
      return JSON.parse(JSON.stringify({ t, k: 'tool', sid: 's', cwd: dir, tool: 'Bash', edits: [e] }));
    };
    const parts = (card: ReviewCard) => [card, ...(card.more ?? [])];
    const shown = (card: ReviewCard, tag: '+' | '-') => parts(card).flatMap((e) => (e.patch ?? []).flatMap((h) => h.lines.filter((l) => l[0] === tag).map((l) => l.slice(1))));
    let [undone, back, stale] = [0, 0, 0];
    for (let seed = 1; seed <= RUNS * 2; seed++) {
      const r = rng(seed);
      const pick = choose(r);
      const alike = r() < 0.3; // lines that look the same: only what comes back is looked at
      let no = 0;
      const some = () => (alike ? pick(['', '}', '}', 'x();', `x = ${Math.floor(r() * 4)}`]) : `line ${no++}`);
      const v0 = Array.from({ length: 5 + Math.floor(r() * 40) }, some);
      let [now, base, commit, yours] = [v0, v0, 0, false];
      const own = new Set(v0); // lines that were there, or that you wrote
      const claudes = { '+': new Set<string>(), '-': new Set<string>() };
      const s = newState();
      for (let t = 1000; t < 3000 + r() * 4000; t += 1000) {
        const was = now;
        if (r() < 0.25) [base, commit] = [now, commit + 1];
        now = [...was];
        for (let n = 0; n < 1 + Math.floor(r() * 2); n++) now.splice(Math.floor(r() * (now.length + 1)), Math.floor(r() * 3), ...Array.from({ length: Math.floor(r() * 3) }, some));
        const who = seed % 3 ? pick(['edit', 'command']) : pick(['edit', 'command', 'you']);
        if (text(now) === text(was) || !now.length || (who === 'command' && text(now) === text(base))) {
          now = was; // nothing changed, or back to the commit, which git does not list
          continue;
        }
        if (who === 'you') {
          yours = true;
          for (const l of now) if (!was.includes(l)) own.add(l);
          continue;
        }
        applyEvents(s, [who === 'edit' ? edited(dir, 'f.txt', text(was), text(now), t) : ran(base, now, commit, t)]);
        for (const l of now) if (!was.includes(l)) claudes['+'].add(l);
        // A line you never committed, taken out by a command, is not in what git says.
        for (const l of was) if (!now.includes(l) && own.has(l) && (who === 'edit' || base.includes(l))) claudes['-'].add(l);
      }
      const [card] = s.review;
      if (!card) continue;
      if (!alike) {
        expect(shown(card, '+'), `seed ${seed}`).toEqual(expect.arrayContaining([...claudes['+']].filter((l) => now.includes(l))));
        expect(shown(card, '-'), `seed ${seed}`).toEqual(expect.arrayContaining([...claudes['-']].filter((l) => !now.includes(l))));
      }
      const all = without(text(now), card);
      if (!yours) expect(all, `seed ${seed}`).toEqual({ text: text(v0) });
      for (let left = true, file = text(now); left; ) {
        const refs = parts(card).flatMap((e, part) => (e.patch ?? []).map((_, hunk): HunkRef => ({ part, hunk })));
        const ref = refs.sort(() => r() - 0.5).find((x) => typeof without(file, card, x) !== 'string');
        if (!ref) break;
        const next = (without(file, card, ref) as { text: string }).text;
        const [added, removed] = [shown(card, '+'), shown(card, '-')];
        // Its lines went, the ones it had replaced are back, and there is not one more or less of any other.
        const [out, back1] = ['+', '-'].map((tag) => parts(card)[ref.part].patch![ref.hunk].lines.filter((l) => l[0] === tag).map((l) => l.slice(1)));
        expect([...next.split('\n'), ...out].sort(), `seed ${seed}, without ${ref.part}/${ref.hunk}`).toEqual([...file.split('\n'), ...back1].sort());
        left = dropChange(card, ref, { before: file, after: next });
        undone++;
        const why = `seed ${seed}, without ${ref.part}/${ref.hunk}`;
        // As it was: nothing to look at any more, but for lines that an edit took out and nobody ever committed. Those could be yours.
        if (!yours) expect(left, why).toBe(next !== text(v0) || parts(card).some((e) => e.patch?.some((h) => h.yours)));
        if (!alike && left) {
          const [held, holds] = [file, next].map((x) => new Set(x.split('\n')));
          expect(shown(card, '+'), why).toEqual(expect.arrayContaining(added.filter((l) => holds.has(l))));
          const lost = removed.filter((l) => !holds.has(l) && own.has(l) && !added.includes(l));
          if (next !== text(base)) expect(shown(card, '-'), why).toEqual(expect.arrayContaining(lost)); // as committed is as asked for
          if (!yours && shown(card, '+').some((l) => held.has(l) && !holds.has(l))) stale++;
        }
        if (left && !yours && next) {
          back++;
          const rest = without(next, card); // and the rest can go too
          if (next === text(v0)) {
            // The file is as it was, so that is only a line an edit took out. It comes back, or Claude is asked to do it.
            if (typeof rest !== 'string') expect([card.start, textDigest(next)], why).toContain(textDigest(rest.text));
            break;
          }
          expect(rest, why).toEqual({ text: text(v0) });
        }
        file = next;
      }
    }
    expect(Math.min(undone, back)).toBeGreaterThan(RUNS);
    expect(stale / undone).toBeLessThan(0.02); // shows one that is gone: an edit over what a command wrote, which nothing tells from a line of yours
  });

  it('one change after the other, it is those lines and no others: however many look the same, and whatever you did to the file in between', { timeout: 30_000 + RUNS * 40 }, () => {
    /** Lines are told apart by who they are, not by what they say. */
    interface Its {
      text: string;
    }
    const file = (lines: Its[]) => lines.map((l) => l.text + '\n').join('');
    /** Which of two equal lines is the new one, the patch says. */
    const follow = (was: Its[], after: string): Its[] => {
      let i = 0;
      const [whole] = structuredPatch('', '', file(was), after, undefined, undefined, { context: 1e6 }).hunks;
      return whole.lines.flatMap((l): Its[] => (l[0] === '+' ? [{ text: l.slice(1) }] : l[0] === '-' ? (i++, []) : [was[i++]]));
    };
    const parts = (card: ReviewCard) => [card, ...(card.more ?? [])];
    let [undone, refused, notYours, later] = [0, 0, 0, 0];
    for (let seed = 1; seed <= RUNS * 3; seed++) {
      const r = rng(seed);
      const pick = choose(r);
      const alike = r() < 0.5; // half of the files are of lines that look the same, the hard ones
      let no = 0;
      const some = () => (alike ? pick(['', '}', '}', '\t}', '  x();', `x = ${Math.floor(r() * 9)}`, `${'y'.repeat(450)}${Math.floor(r() * 3)}`, paragraph(r)]) : `line ${no++}`);
      let now = Array.from({ length: 8 + Math.floor(r() * 40) }, (): Its => ({ text: some() }));
      /** Each of Claude's edits: the file it found, and the one it left. */
      const edits: { found: Its[]; left: Its[] }[] = [];
      const you = r() < 0.4;
      for (let k = 0; k < 2 + Math.floor(r() * 3) + (you ? 1 : 0); k++) {
        const was = now;
        const next = [...was];
        const some1 = () => Math.floor(r() * (next.length + 1));
        const copy = (lines: Its[]) => lines.map((l) => ({ ...l }));
        if (you && r() < 0.4) {
          const from = some1();
          const block = next.slice(from, from + 1 + Math.floor(r() * 12));
          const how = pick(['add', 'copy', 'move', 'keep a copy', 'undo']);
          if (how === 'add') next.splice(some1(), Math.floor(r() * 2), { text: some() });
          else if (how === 'copy') next.splice(some1(), 0, ...copy(block));
          else if (how === 'move') next.splice(some1(), 0, ...next.splice(from, block.length));
          // What it made kept further up, and the rest put back as it was.
          else if (edits.length) next.splice(0, next.length, ...(how === 'undo' ? [] : copy(block)), ...edits[edits.length - 1].found);
          if (file(next) !== file(was)) now = next;
          continue;
        }
        for (let n = 0; n < 1 + Math.floor(r() * 2); n++) next.splice(some1(), Math.floor(r() * 3), ...Array.from({ length: Math.floor(r() * 4) }, (): Its => ({ text: some() })));
        if (!next.length || file(next) === file(was)) continue;
        now = follow(was, file(next));
        edits.push({ found: was, left: now });
      }
      if (edits.length < 2) continue;
      const s = newState();
      applyEvents(s, edits.map((e, k) => edited(dir, 'f.txt', file(e.found), file(e.left), 1000 + k)));
      const [card] = s.review;
      const n = (h: PatchHunk, not: string) => h.lines.filter((l) => l[0] !== not && l[0] !== '\\').length;
      for (let done = 0; ; done++) {
        /** The lines there are when that change goes, or null: then it is not for the panel to say. */
        const expected = ({ part, hunk }: HunkRef): { at: number; lines: (v: Its[]) => Its[] } | null => {
          const h = parts(card)[part].patch![hunk];
          const [old, left] = [edits[part].found.slice(h.oldStart - 1, h.oldStart - 1 + n(h, '+')), edits[part].left.slice(h.newStart - 1, h.newStart - 1 + n(h, '-'))];
          const [above, below] = [h.lines, [...h.lines].reverse()].map((lines) => lines.findIndex((l) => l[0] !== ' '));
          /** Where all it shows is still there, line for line, and next to the end of the file if it was. */
          const stands = (v: Its[]) => {
            const at = v.indexOf(left[0]);
            return at >= 0 && left.every((l, k) => v[at + k] === l) && (above === 3 || !at) && (below === 3 || at + left.length === v.length) ? at : -1;
          };
          const alone = edits.slice(part).every((e, k, all) => file(e.left) === file(all[k + 1]?.found ?? now));
          /** Does a later change lie on both sides of it? */
          const spanned = parts(card).some((e, p) => p > part && e.patch!.some((x) => x.newStart - 1 < stands(edits[p].left) + above && stands(edits[p].left) + left.length - below < x.newStart - 1 + n(x, '-')));
          if (!alone || spanned || !edits.slice(part).every((e) => stands(e.left) >= 0)) return null;
          // Your lines there and back again are the same file: Claude's.
          return { at: stands(edits[edits.length - 1].left), lines: (v) => [...v.slice(0, stands(v)), ...old, ...v.slice(stands(v) + left.length)] };
        };
        const can: HunkRef[] = [];
        for (const [part, e] of parts(card).entries())
          for (const hunk of e.patch!.keys()) {
            const want = expected({ part, hunk });
            const got = without(file(now), card, { part, hunk });
            expect(got, `seed ${seed}, ${done} gone, ${part}/${hunk}`).toEqual(want ? { text: file(want.lines(edits[edits.length - 1].left)), line: want.at + 1 } : 'changed');
            if (want) can.push({ part, hunk });
            else refused++;
          }
        const all = without(file(now), card);
        if (typeof all === 'string') notYours++;
        else expect(all, `seed ${seed}, ${done} gone, all of it`).toEqual({ text: file(edits[0].found) });
        if (!can.length) break;
        const ref = pick(can);
        const { lines } = expected(ref)!;
        const before = file(now);
        const those = edits.slice(ref.part).map((e) => lines(e.left));
        undone++;
        if (done) later++;
        now = those[those.length - 1];
        if (!dropChange(card, ref, { before, after: file(now) })) break;
        those.forEach((left, k) => {
          edits[ref.part + k].left = left;
          if (k) edits[ref.part + k].found = those[k - 1];
        });
        if (file(edits[ref.part].left) === file(edits[ref.part].found)) edits.splice(ref.part, 1);
        // Back at what one of them had found: that one and those after it are gone as well.
        if (parts(card).length < edits.length) expect(file(edits[parts(card).length].found), `seed ${seed}, ${done + 1} gone`).toBe(file(now));
        edits.length = parts(card).length;
      }
    }
    expect(Math.min(undone, refused) / (undone + refused)).toBeGreaterThan(0.2); // both were tried
    expect(Math.min(later, notYours)).toBeGreaterThan(RUNS / 4);
  });

  it('one change of several comes out as `git apply -R` takes it out, where lines are all different', { timeout: 30_000 + RUNS * 40 }, () => {
    let [undone, refused] = [0, 0];
    for (let seed = 1; seed <= RUNS / 5; seed++) {
      const r = rng(seed);
      let no = 0;
      /** Lines added, removed and changed at `n` places. Not near the ends: there git goes by other rules. */
      const next = (lines: string[], n: number) => {
        const out = [...lines];
        for (let k = 0; k < n; k++) out.splice(5 + Math.floor(r() * (out.length - 12)), Math.floor(r() * 3), ...Array.from({ length: Math.floor(r() * 3) }, () => `new ${no++}`));
        return out;
      };
      const v0 = numbered(30 + Math.floor(r() * 40));
      const v1 = next(v0, 1 + Math.floor(r() * 2));
      const v2 = next(v1, 1);
      const v3 = next(v2, 1);
      if (new Set([v0, v1, v2, v3].map((v) => text(v))).size < 4) continue;
      const card = cardFrom('f.txt', [v0, v1, v2, v3].map((v) => text(v)));
      const { hunks } = structuredPatch('', '', text(v0), text(v1), '', '', { context: 3 });
      for (const [hunk, h] of hunks.entries()) {
        const got = without(text(v3), card, { part: 0, hunk });
        fs.writeFileSync(at('f'), text(v3));
        fs.writeFileSync(at('p'), ['--- a/f', '+++ b/f', `@@ -${h.oldStart},${h.oldLines} +${h.newStart},${h.newLines} @@`, ...h.lines].join('\n') + '\n');
        const { status } = spawnSync('git', ['-c', 'core.autocrlf=false', 'apply', '-R', 'p'], { cwd: dir });
        expect(typeof got !== 'string', `seed ${seed}`).toBe(status === 0);
        if (typeof got === 'string') refused++;
        else {
          undone++;
          expect(got.text, `seed ${seed}`).toBe(read('f'));
        }
      }
    }
    expect(Math.min(undone, refused) / (undone + refused)).toBeGreaterThan(0.1); // both were tried
  });
});
