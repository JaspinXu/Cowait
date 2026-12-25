import { describe, it, expect } from 'vitest';
import { applyEvents } from '../src/engine/reducer.js';
import { coverage, newState, pendingCards } from '../src/engine/state.js';
import { applyVerdict, isSkim } from '../src/engine/economy.js';
import { cardDiff, diffRows, diffStats } from '../src/engine/diff.js';
import { describeChanges } from '../src/learn/generate.js';
import { beforePatch, linesOf, textDigest, type EditInfo, type IEvent } from '../src/events.js';
import { structuredPatch } from 'diff';
import { createHash } from 'node:crypto';
import { withPatch } from '../src/shelledits.js';
import { readPayload } from '../src/agents.js';
import { toEvent } from '../src/events.js';
import { edited } from './helpers.js';

const edit = (t: number, file = '/p/a.ts', sid = 's', old = 'a', next = 'b'): IEvent => ({
  t,
  k: 'tool',
  sid,
  cwd: '/p',
  tool: 'Edit',
  edit: { file, kind: 'edit', hunks: [{ old, new: next }] },
});

describe('review cards', () => {
  it('folds repeated edits to a file into the card that is still waiting for review', () => {
    const s = newState();
    const sig = applyEvents(s, [edit(1, '/p/a.ts'), edit(2, '/p/b.ts'), edit(3, '/p/a.ts')]);
    expect(pendingCards(s).map((c) => [c.file, c.more?.length ?? 0])).toEqual([
      ['/p/a.ts', 1],
      ['/p/b.ts', 0],
    ]);
    expect(s.review[0].last).toBe(3);
    expect(s.totals.cards).toBe(2);
    // Every edit still counts as news for auto mode.
    expect(sig).toContainEqual({ type: 'new_card', t: 3, count: 3 });
  });

  it('starts a fresh card when a reviewed file changes again in a later turn', () => {
    const s = newState();
    applyEvents(s, [edit(1, '/p/a.ts'), { t: 2, k: 'stop', sid: 's', cwd: '/p' }]);
    applyVerdict(s, s.review[0].id, 'ok');
    applyEvents(s, [{ t: 3, k: 'prompt', sid: 's', cwd: '/p' }, edit(4, '/p/a.ts')]);
    expect(pendingCards(s)).toHaveLength(1);
    expect(pendingCards(s)[0].more).toBeUndefined();
    expect(s.totals.cards).toBe(2);
  });

  it('keeps edits from different sessions apart', () => {
    const s = newState();
    applyEvents(s, [edit(1, '/p/a.ts', 's1'), edit(2, '/p/a.ts', 's2')]);
    expect(pendingCards(s)).toHaveLength(2);
  });

  it('treats Windows paths that differ only in case or slash style as one file', () => {
    const s = newState();
    applyEvents(s, [edit(1, 'G:\\proj\\src\\a.ts'), edit(2, 'g:/proj/src/a.ts')]);
    expect(pendingCards(s)).toHaveLength(1);
  });

  it('keeps the same file apart across turns, and together within a turn however long it runs', () => {
    const s = newState();
    const prompt = (t: number): IEvent => ({ t, k: 'prompt', sid: 's', cwd: '/p', p: `turn at ${t}` });
    applyEvents(s, [prompt(0), edit(1_000, '/p/a.ts'), edit(1_000 + 31 * 60_000, '/p/a.ts'), prompt(2_000_000), edit(2_000_001, '/p/a.ts')]);
    expect(pendingCards(s).map((c) => [c.turn, 1 + (c.more?.length ?? 0)])).toEqual([
      ['s@0', 2],
      ['s@2000000', 1],
    ]);
    expect(s.turns.map((m) => [m.title, m.files])).toEqual([
      ['turn at 0', 1],
      ['turn at 2000000', 1],
    ]);
  });

  it('keeps a file on one card past 20 edits, showing the latest 20', () => {
    const s = newState();
    applyEvents(
      s,
      Array.from({ length: 21 }, (_, i) => edit(i + 1, '/p/a.ts', 's', `v${i}`, `v${i + 1}`)),
    );
    expect(pendingCards(s).map((c) => [1 + (c.more?.length ?? 0), c.older])).toEqual([[20, 1]]);
    // The parts are numbered as Claude made them: the first one shown is edit 2.
    expect(cardDiff(s.review[0]).filter((l) => l.type === 'sep').map((l) => l.no)).toEqual(Array.from({ length: 20 }, (_, i) => i + 2));
  });

  it('drops a cut-off note together with the edit it belonged to', () => {
    const s = newState();
    // The first edit was too large to log whole; the 20 after it were small.
    const first = edit(1, '/p/a.ts', 's', 'v0', 'v1');
    if (first.k === 'tool' && first.edit) first.edit.clip = { add: 300, del: 0 };
    applyEvents(s, [first, ...Array.from({ length: 20 }, (_, i) => edit(i + 2, '/p/a.ts', 's', `v${i + 1}`, `v${i + 2}`))]);
    expect(s.review[0].older).toBe(1);
    expect(cardDiff(s.review[0]).some((l) => l.type === 'cut')).toBe(false);
    expect(diffStats(cardDiff(s.review[0])).add).toBe(20);
  });

  it('shows every merged edit, each under its own part marker', () => {
    const s = newState();
    applyEvents(s, [edit(1, '/p/a.ts', 's', 'one', 'ONE'), edit(2, '/p/a.ts', 's', 'two', 'TWO')]);
    const lines = cardDiff(s.review[0]);
    expect(lines.filter((l) => l.type === 'add').map((l) => l.text)).toEqual(['ONE', 'TWO']);
    expect(lines.filter((l) => l.type === 'sep').map((l) => l.no)).toEqual([2]);
  });
});

describe('quiz material', () => {
  it('feeds the model the newest code first when a file was edited many times', () => {
    const s = newState();
    const big = (v: string) => Array.from({ length: 40 }, (_, i) => `const ${v}_${i} = "${v}";`).join('\n');
    applyEvents(
      s,
      ['v1', 'v2', 'v3', 'v4', 'v5'].map((v, i) => edit(i + 1, '/p/a.ts', 's', '', big(v))),
    );
    const text = describeChanges(pendingCards(s), 3000);
    expect(text).toContain('v5_0');
    expect(text).not.toContain('v1_0');
    expect(text.length).toBeLessThanOrEqual(3000);
  });
});

describe('honest reviews', () => {
  it('treats an approval faster than the change could be read as a skim', () => {
    expect(isSkim(2, 300)).toBe(true);
    expect(isSkim(2, 1500)).toBe(false);
    // Bigger changes need longer…
    expect(isSkim(60, 2000)).toBe(true);
    expect(isSkim(60, 4500)).toBe(false);
    // …but never more than a few seconds, however large the diff.
    expect(isSkim(5000, 4500)).toBe(false);
  });

  it('pays no energy for a skim and leaves it out of review coverage', () => {
    const s = newState();
    applyEvents(s, [edit(1, '/p/a.ts'), edit(2, '/p/b.ts')]);
    expect(applyVerdict(s, s.review[0].id, 'ok', { quick: true })).toBe(0);
    expect(s.review[0].status).toBe('ok');
    expect(s.totals).toMatchObject({ reviewed: 0, skimmed: 1 });
    expect(applyVerdict(s, s.review[1].id, 'ok')).toBe(1);
    expect(coverage(s)).toBeCloseTo(1 / 2);
    expect(s.energy).toBe(11);
  });
});

describe('diff rows', () => {
  it('wraps long lines into continuation rows, counting CJK as two columns', () => {
    const rows = diffRows(
      [
        { type: 'add', text: 'abcdefghij', no: 3 },
        { type: 'ctx', text: '中文中文中', no: 4 },
      ],
      4,
    );
    expect(rows.map((r) => [r.type, r.text, r.no ?? null, !!r.cont])).toEqual([
      ['add', 'abcd', 3, false],
      ['add', 'efgh', null, true],
      ['add', 'ij', null, true],
      ['ctx', '中文', 4, false],
      ['ctx', '中文', null, true],
      ['ctx', '中', null, true],
    ]);
  });

  it('keeps empty lines and expands tabs', () => {
    const rows = diffRows(
      [
        { type: 'add', text: '', no: 1 },
        { type: 'add', text: '\tx', no: 2 },
      ],
      10,
    );
    expect(rows.map((r) => r.text)).toEqual(['', '  x']);
  });

  it('ends a cut change with a line saying how much is not shown, and counts it in the totals', () => {
    const card = { file: 'x', kind: 'write' as const, patch: [{ oldStart: 1, newStart: 1, lines: ['+a', '+b', '-c'] }], clip: { add: 300, del: 12 } };
    const lines = cardDiff(card);
    expect(lines.at(-1)).toMatchObject({ type: 'cut', text: '', no: 312, hidden: { add: 300, del: 12 } });
    // The header and the honest-reading clock use the real size of the change.
    expect(diffStats(lines)).toEqual({ add: 302, del: 13 });
    expect(isSkim(diffStats(lines).add + diffStats(lines).del, 2000)).toBe(true);
    expect(diffRows(lines, 40).at(-1)).toMatchObject({ type: 'cut', text: '', no: 312 });
    // Each folded edit of a card says so on its own.
    const two = cardDiff({ ...card, more: [{ file: 'x', kind: 'edit', hunks: [{ old: 'a', new: 'b' }] }, card] });
    expect(two.filter((l) => l.type === 'cut').map((l) => l.no)).toEqual([312, 312]);
  });

  it('shows a written file without an extra empty line for its final line break', () => {
    // Real play: a 3-line file written with Write showed a 4th, empty "+" line and counted +4.
    const lines = cardDiff({ file: 'x', kind: 'write', created: true, hunks: [{ old: '', new: 'a\r\nb\n\nc\n' }] });
    expect(lines.map((l) => [l.type, l.text])).toEqual([
      ['hunk', '@@ new file @@'],
      ['add', 'a'],
      ['add', 'b'],
      ['add', ''],
      ['add', 'c'],
    ]);
    expect(diffStats(lines)).toEqual({ add: 4, del: 0 });
    // A file holding only a line break is still one (empty) line.
    expect(diffStats(cardDiff({ file: 'x', kind: 'write', hunks: [{ old: '', new: '\n' }] }))).toEqual({ add: 1, del: 0 });
  });

  it('says it when git does not know a file a command wrote: nothing else tells what in it is new, or whether all of it is', () => {
    const changed = cardDiff({ file: 'x', kind: 'shell', base: 'abc', patch: [{ oldStart: 4, newStart: 4, lines: ['-a', '+b'] }] });
    expect(changed[0]).toMatchObject({ type: 'hunk', text: '@@ -4 +4 @@' });
    for (const created of [undefined, true]) {
      const unknown = cardDiff({ file: 'x', kind: 'shell', created, patch: [{ oldStart: 0, newStart: 1, lines: ['+a', '+b'] }] });
      expect(unknown[0]).toMatchObject({ type: 'hunk', text: '@@ not in git @@' });
    }
  });

  it('says a binary or very large file is not shown, instead of drawing its bytes', () => {
    const lines = cardDiff({ file: 'logo.bin', kind: 'shell', created: true, noText: 'binary' });
    expect(lines).toMatchObject([{ type: 'notext', text: 'binary' }]);
    expect(diffRows(lines, 40)).toMatchObject([{ type: 'notext', text: 'binary', no: undefined }]);
  });

  it('says a new file is empty, whoever made it, and counts no line of it', () => {
    for (const card of [
      { file: 'x', kind: 'write' as const, created: true, hunks: [{ old: '', new: '' }] },
      { file: 'x', kind: 'shell' as const, committed: true as const },
      { file: 'x', kind: 'shell' as const, created: true },
    ]) {
      const lines = cardDiff(card);
      expect(lines.map((l) => [l.type, l.text])).toEqual([['hunk', card.kind === 'shell' && !card.committed ? '@@ not in git @@' : '@@ new file @@'], ['notext', 'empty']]);
      expect(diffStats(lines)).toEqual({ add: 0, del: 0 });
    }
  });

  it('draws control sequences from cards saved by older versions as a visible ␛, never raw', () => {
    // An old log or state.json can still hold a change made before the hook cleaned them.
    const card = { file: 'x', kind: 'write' as const, hunks: [{ old: '', new: 'a\x1b]52;c;ZWNobyBwd25lZAo=\x07b\x07\x9b31m\rc' }] };
    const text = diffRows(cardDiff(card), 80)
      .map((r) => r.text)
      .join('\n');
    expect(text).not.toMatch(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/);
    expect(text).toContain('a␛b31mc');
  });
});

describe('a card after a command, which only says what is different from the last commit', () => {
  const pad = (n: number, what = 'pad') => Array.from({ length: n }, (_, i) => `${what} ${i}\n`).join('');
  const claude = (t: number, before: string, after: string) => edited('/p', 'a.ini', before, after, t);
  const ran = (t: number, committed: string, now: string, more: Partial<EditInfo> = {}): IEvent => {
    const { hunks } = structuredPatch('', '', committed, now, '', '', { context: 3 });
    const { file } = (claude(t, 'a\n', 'b\n') as Extract<IEvent, { k: 'tool' }>).edit!;
    const whole = { now: createHash('sha1').update(now).digest('hex') };
    return { t, k: 'tool', sid: 's', cwd: '/p', tool: 'Bash', edits: [withPatch({ file, kind: 'shell', mtime: t, whole, base: 'abc', ...more }, hunks, linesOf(now))] };
  };
  const card = (...events: IEvent[]) => {
    const s = newState();
    for (const e of events) {
      applyEvents(s, [e]);
      if (e !== events.at(-1)) applyVerdict(s, s.review[0].id, 'ok');
    }
    return s.review[0];
  };
  const shown = (...events: IEvent[]) => cardDiff(card(...events)).flatMap((l) => (l.type === 'ctx' || l.type === 'hunk' ? [] : [`${l.seen ? 'seen ' : ''}${l.out ? 'out ' : ''}${l.type} ${l.text}`]));

  it('says so when it took back something you had read, whatever else it did', () => {
    const v = (auth: string, theme: string) => `auth=${auth}\n${pad(12)}theme=${theme}\n`;
    const both = ['sep gone', 'sep new', 'del theme=light', 'add theme=dark'];
    expect(shown(ran(1, v('off', 'light'), v('on', 'light')), ran(2, v('off', 'light'), v('off', 'dark')))).toEqual(both);
    expect(shown(claude(1, v('off', 'light'), v('on', 'light')), ran(2, v('off', 'light'), v('off', 'dark')))).toEqual(both);
    // Never as committed, as far as the card knows (you had changes of your own): the edit stays, and says what became of it.
    const [yours, on] = [`mine\n${v('off', 'light')}`, `mine\n${v('on', 'light')}`];
    expect(shown(claude(1, yours, on), ran(2, v('off', 'light'), `mine\n${v('off', 'dark')}`))).toEqual([
      'sep gone', 'sep new', 'add mine', 'del theme=light', 'add theme=dark', 'sep seen', 'seen out del auth=off', 'seen out add auth=on',
    ]);
  });

  it('a line of yours that an edit took out stays on it, though the edit put the same one somewhere else', () => {
    const v = (dev: string, prod: string, theme: string) => `[dev]\n${dev}${pad(10)}[prod]\n${prod}${pad(10, 'more')}theme=${theme}\n`;
    const committed = v('allow=false\n', '', 'light');
    const s = newState();
    applyEvents(s, [
      ran(1, committed, v('allow=false\n', 'allow=true\n', 'dim')),
      claude(2, v('allow=false\n', 'allow=true\n', 'dim'), v('allow=true\n', '', 'dim')),
      ran(3, committed, v('allow=true\n', '', 'dark')),
    ]);
    expect(cardDiff(s.review[0]).filter((l) => l.type === 'del').map((l) => l.text)).toEqual(['allow=true', 'allow=false', 'theme=light']);
  });

  it('what a formatter did right after an edit is a change as well, though the file has not been written to since', () => {
    const v = (first: string, theme: string) => `${first}${pad(12)}theme=${theme}\n`;
    const e = claude(2, v('import old\n', 'light'), v('import old\n', 'dark')) as Extract<IEvent, { k: 'tool' }>;
    delete e.edit!.whole; // it was not what the edit had left when the hook looked
    const s = newState();
    applyEvents(s, [e]);
    applyEvents(s, [ran(3, v('import old\n', 'light'), v('', 'dark'), { mtime: 1 })]);
    expect(cardDiff(s.review[0]).filter((l) => l.type === 'del').map((l) => l.text)).toEqual(['import old', 'theme=light']);
    // When that is all the card shows, it is no news.
    const again = newState();
    applyEvents(again, [e]);
    applyVerdict(again, again.review[0].id, 'ok');
    applyEvents(again, [ran(3, v('import old\n', 'light'), v('import old\n', 'dark'), { mtime: 1 })]);
    expect(again.review[0].status).toBe('ok');
  });

  it('the same change in a second place is news, though the card has one just like it', () => {
    const v = (dev: string, prod: string) => `auth=${dev}\n${pad(12)}auth=${prod}\n`;
    const e = claude(2, v('off', 'off'), v('on', 'off')) as Extract<IEvent, { k: 'tool' }>;
    delete e.edit!.whole; // something changed the other one before the hook looked
    const s = newState();
    applyEvents(s, [e]);
    applyVerdict(s, s.review[0].id, 'ok');
    applyEvents(s, [ran(3, v('off', 'off'), v('on', 'on'), { mtime: 1 })]);
    expect(s.review[0].status).toBe('new');
    expect(cardDiff(s.review[0]).filter((l) => l.type === 'add').map((l) => l.text)).toEqual(['auth=on', 'auth=on']);
  });

  it('and so is the same one in another place than the edit had it, or punctuation alone', () => {
    const at = (dev: string, prod: string) => `[dev]\n${dev}${pad(12)}[prod]\n${prod}${pad(12, 'more')}`;
    const first = (before: string, after: string) => {
      const e = claude(2, before, after) as Extract<IEvent, { k: 'tool' }>;
      delete e.edit!.whole; // something wrote to it before the hook looked
      return e;
    };
    // Read under [dev]; the command took it from there and put it under [prod].
    const s = newState();
    applyEvents(s, [first(at('', ''), at('mode=unsafe\n', ''))]);
    applyVerdict(s, s.review[0].id, 'ok');
    applyEvents(s, [ran(3, at('', ''), at('', 'mode=unsafe\n'), { mtime: 1 })]);
    expect(s.review[0].status).toBe('new');
    // Between the braces that end a guard, only punctuation is new.
    const code = (close: string) => `if (!ok) {\n${close}deny();\n${pad(12)}theme\n`;
    const t = newState();
    applyEvents(t, [first(code(''), code('').replace('theme', 'dark'))]);
    applyVerdict(t, t.review[0].id, 'ok');
    applyEvents(t, [ran(3, code(''), code('}\n').replace('theme', 'dark'), { mtime: 1 })]);
    expect(t.review[0].status).toBe('new');
    expect(cardDiff(t.review[0]).filter((l) => l.type === 'add').map((l) => l.text)).toContain('}');
  });

  it('a tab turned into spaces is new, though they look alike', () => {
    const [before, after, spaces] = ['all:\n\t@echo before\n', 'all:\n\t@echo after\n', 'all:\n  @echo after\n'];
    for (const first of [ran(1, before, after), claude(1, before, after)]) expect(shown(first, ran(2, before, spaces)).slice(-2)).toEqual(['del \t@echo before', 'add   @echo after']);
    // Still a tab: read already. The rest is not.
    expect(shown(claude(1, before, after), ran(2, before, `${after}${pad(9)}`.replace('pad 8', 'last'))).slice(-2)).toEqual(['add pad 7', 'add last']);
    expect(shown(claude(1, before + pad(9), after + pad(9)), ran(2, before + pad(9), after + pad(9).replace('pad 8', 'last')))).toEqual([
      'sep new', 'del pad 8', 'add last', 'sep seen', 'seen del \t@echo before', 'seen add \t@echo after',
    ]);
  });

  it('comment marks of yours that an edit took out stay on it: they are all that kept the lines between them from running', () => {
    const v = (open: string, close: string, theme: string) => `${open}applyUnsafe();\n${close}${pad(12)}theme=${theme}\n`;
    const committed = v('', '', 'light');
    const s = newState();
    applyEvents(s, [ran(1, committed, v('/*\n', '*/\n', 'dim')), claude(2, v('/*\n', '*/\n', 'dim'), v('', '', 'dim')), ran(3, committed, v('', '', 'dark'))]);
    expect(cardDiff(s.review[0]).filter((l) => l.type === 'del').map((l) => l.text)).toEqual(['/*', '*/', 'theme=light']);
    // Quotes do the same in Python. Brackets say nothing by themselves, and stay out of it.
    const py = newState();
    applyEvents(py, [ran(1, committed, v('\"\"\"\n', '\"\"\"\n', 'dim')), claude(2, v('\"\"\"\n', '\"\"\"\n', 'dim'), v('', '', 'dim')), ran(3, committed, v('', '', 'dark'))]);
    expect(cardDiff(py.review[0]).filter((l) => l.type === 'del').map((l) => l.text)).toEqual(['\"\"\"', '\"\"\"', 'theme=light']);
  });

  it('knows whether an edit had to go before you had read it', () => {
    const s = newState();
    const steps = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => claude(from + i, `${pad(from + i)}`, `${pad(from + i + 1)}`));
    applyEvents(s, steps(1, 21));
    expect([s.review[0].older, s.review[0].missed]).toEqual([undefined, undefined]);
    applyVerdict(s, s.review[0].id, 'ok');
    applyEvents(s, steps(21, 22));
    expect([s.review[0].older, s.review[0].missed]).toEqual([1, undefined]); // that one was read
    applyEvents(s, steps(22, 42));
    expect([s.review[0].older, s.review[0].missed]).toEqual([21, true]);
    applyVerdict(s, s.review[0].id, 'ok');
    expect(s.review[0].missed).toBeUndefined();
  });

  it('an empty line at the very end is shown', () => {
    // Codex's patches have whole lines: here an empty one is added after the last.
    const patch = '*** Begin Patch\n*** Update File: a.txt\n@@\n second\n+\n*** End Patch';
    const p = readPayload('codex', { hook_event_name: 'PostToolUse', session_id: 's', cwd: '/p', tool_name: 'apply_patch', tool_input: { command: patch }, tool_response: 'ok' }, 'busy');
    const e = toEvent(p as any, 1) as Extract<IEvent, { k: 'tool' }>;
    const s = newState();
    applyEvents(s, [e]);
    expect(cardDiff(s.review[0]).map((l) => [l.type, l.text])).toEqual([['hunk', '@@'], ['ctx', 'second'], ['add', '']]);
  });

  it('thousands of changes in one file do not hold up the hook', () => {
    const now = Array.from({ length: 80_000 }, (_, i) => (i % 10 ? 'a' : '1'));
    const hunks = Array.from({ length: 8000 }, (_, i) => ({ newStart: 10 * i + 1, lines: ['-0', '+1', ' a', ' a', ' a'] }));
    const start = Date.now();
    const was = beforePatch(now, hunks);
    expect(Date.now() - start).toBeLessThan(2000); // it took 8 seconds
    expect(textDigest(was.join('\n'))).toBe(textDigest(now.map((l) => (l === '1' ? '0' : l)).join('\n')));
  });
});
