import { describe, it, expect } from 'vitest';
import { applyEvents, sweep } from '../src/engine/reducer.js';
import { localDay, newState, normalizeState, pendingCards, coverage } from '../src/engine/state.js';
import { applyVerdict, grantDaily, ECON } from '../src/engine/economy.js';
import { chooseMode, predictWait } from '../src/engine/predict.js';
import { DEFAULT_CONFIG } from '../src/config.js';
import { cardDiff } from '../src/engine/diff.js';
import { isTestCommand, testOutcome } from '../src/testdetect.js';
import { rate, nextCard } from '../src/learn/srs.js';
import { parseCards, wholeCards } from '../src/learn/generate.js';
import { toEvent, type IEvent } from '../src/events.js';

const edit = (t: number, file = '/p/a.ts'): IEvent => ({ t, k: 'tool', sid: 's', cwd: '/p', tool: 'Edit', edit: { file, kind: 'edit', hunks: [{ old: 'a', new: 'b' }] } });

describe('reducer', () => {
  it('pays coins for outcomes, not for waiting', () => {
    const s = newState();
    const sig = applyEvents(s, [
      { t: 0, k: 'prompt', sid: 's', cwd: '/p' },
      edit(1000),
      { t: 2000, k: 'tool', sid: 's', cwd: '/p', tool: 'Bash', bash: { cmd: 'npm test', test: true, result: 'pass' } },
      { t: 60_000, k: 'stop', sid: 's', cwd: '/p' },
    ]);
    expect(s.coins).toBe(13);
    expect(s.totals).toMatchObject({ turns: 1, testsPassed: 1, cards: 1 });
    // The last run of a turn counts: passing before an edit says nothing about the edit.
    const run = (t: number, result: 'pass' | 'fail' | 'unknown'): any => ({ t, k: 'tool', sid: 's', cwd: '/p', tool: 'Bash', bash: { test: true, result } });
    const turn = (...results: ('pass' | 'fail' | 'unknown')[]) => {
      const x = newState();
      const sigs = applyEvents(x, [{ t: 1, k: 'prompt', sid: 's', cwd: '/p' }, ...results.map((r, i) => run(i + 2, r)), { t: 90, k: 'stop', sid: 's', cwd: '/p' }]);
      const { pass, fail } = sigs.find((g: any) => g.type === 'turn_done') as any;
      return { pass, fail };
    };
    expect(turn('pass', 'fail')).toEqual({ pass: false, fail: true });
    expect(turn('fail', 'pass', 'unknown')).toEqual({ pass: true, fail: false });
    expect(s.history).toEqual([{ cwd: '/p', ms: 60_000, t: 60_000 }]);
    expect(pendingCards(s)).toHaveLength(1);
    expect(sig.map((x) => x.type)).toEqual(['turn_start', 'turn_done', 'new_card']);

    // A 20-minute turn that only chats earns nothing.
    applyEvents(s, [
      { t: 100_000, k: 'prompt', sid: 's', cwd: '/p' },
      { t: 1_300_000, k: 'stop', sid: 's', cwd: '/p' },
    ]);
    expect(s.coins).toBe(13);
    // A working turn whose tests fail earns only the base.
    applyEvents(s, [
      { t: 2_000_000, k: 'prompt', sid: 's', cwd: '/p' },
      { t: 2_000_100, k: 'tool', sid: 's', cwd: '/p', tool: 'Bash', bash: { cmd: 'pytest', test: true, result: 'fail' } },
      { t: 2_000_200, k: 'stop', sid: 's', cwd: '/p' },
    ]);
    expect(s.coins).toBe(16);
  });

  it('flags a busy session that needs approval, ignores idle notifications', () => {
    const s = newState();
    applyEvents(s, [{ t: 0, k: 'notify', sid: 's', cwd: '/p', msg: 'waiting for input' }]);
    expect(s.sessions.s.status).toBe('idle');
    const sig = applyEvents(s, [
      { t: 1, k: 'prompt', sid: 's', cwd: '/p' },
      { t: 2, k: 'notify', sid: 's', cwd: '/p', msg: 'Claude needs your permission to use Bash' },
    ]);
    expect(s.sessions.s.status).toBe('attention');
    expect(sig.at(-1)).toMatchObject({ type: 'attention' });
    applyEvents(s, [{ t: 3, k: 'tool', sid: 's', cwd: '/p', tool: 'Bash' }]);
    expect(s.sessions.s.status).toBe('busy');
  });

  it('ends a turn that died on an API error: says why, pays nothing, keeps it out of the wait prediction', () => {
    const s = newState();
    const sig = applyEvents(s, [
      { t: 0, k: 'prompt', sid: 's', cwd: '/p' },
      edit(1000),
      { t: 5000, k: 'stop', sid: 's', cwd: '/p', err: 'rate_limit', why: 'API Error: Rate limit reached' },
    ]);
    expect(s.sessions.s.status).toBe('idle');
    expect(sig.find((x) => x.type === 'turn_done')).toMatchObject({ err: 'rate_limit', why: 'API Error: Rate limit reached', coins: 0, edits: 1 });
    expect(s.coins).toBe(0);
    expect(s.turns[0].end).toBe(5000);
    expect(s.history).toEqual([]);
    // What Claude Code sends while it waits out a usage limit is no new alert: the turn is over.
    expect(applyEvents(s, [{ t: 65_000, k: 'notify', sid: 's', cwd: '/p', msg: 'Continuing your task', nt: 'quota_auto_resume_fired' }])).toEqual([]);
  });

  it('only flags notifications that ask for you, not news like "your answer was sent"', () => {
    const notify = (t: number, type?: string) =>
      toEvent({ hook_event_name: 'Notification', session_id: 's', cwd: '/p', message: 'm' + t, ...(type ? { notification_type: type } : {}) }, t)!;
    const s = newState();
    applyEvents(s, [{ t: 0, k: 'prompt', sid: 's', cwd: '/p' }]);
    const news = ['elicitation_response', 'elicitation_complete', 'quota_auto_resume_fired', 'quota_auto_resume_disabled', 'plugin_notification', 'agent_completed', 'auth_success'];
    for (const [i, type] of news.entries()) {
      expect(applyEvents(s, [notify(i + 1, type)]), type).toEqual([]);
      expect(s.sessions.s.status, type).toBe('busy');
    }
    // Older Claude Code sent no type: still counts.
    const asks = ['permission_prompt', 'idle_prompt', 'elicitation_dialog', 'elicitation_url_dialog', 'agent_needs_input', 'quota_auto_resume_stale', undefined];
    for (const [i, type] of asks.entries()) {
      applyEvents(s, [{ t: 100 + i * 2, k: 'tool', sid: 's', cwd: '/p', tool: 'Bash' }]);
      expect(applyEvents(s, [notify(101 + i * 2, type)]), String(type)).toMatchObject([{ type: 'attention', msg: 'm' + (101 + i * 2) }]);
      expect(s.sessions.s.status).toBe('attention');
    }
  });

  it('marks relayed notes as delivered and tracks coverage', () => {
    const s = newState();
    applyEvents(s, [edit(1, '/p/a.ts'), edit(2, '/p/b.ts'), edit(3, '/p/c.ts')]);
    const [a, b, c] = s.review;
    expect(applyVerdict(s, a.id, 'ok')).toBe(1);
    expect(applyVerdict(s, b.id, 'flag', { note: 'fix this', noteId: 'note1' })).toBe(2);
    expect(applyVerdict(s, b.id, 'ok')).toBe(0); // already decided
    applyVerdict(s, c.id, 'skip');
    expect(s.energy).toBe(13);
    expect(coverage(s)).toBeCloseTo(2 / 3);
    applyEvents(s, [{ t: 9, k: 'delivered', sid: 's', ids: ['note1'] }]);
    expect(s.review[1].delivered).toBe(true);
    expect(s.totals.delivered).toBe(1);
  });

  it('caps the card queue, dropping reviewed cards first', () => {
    const s = newState();
    applyEvents(s, [edit(1)]);
    applyVerdict(s, s.review[0].id, 'ok');
    applyEvents(
      s,
      Array.from({ length: ECON.maxCards }, (_, i) => edit(10 + i, `/p/f${i}.ts`)),
    );
    expect(s.review).toHaveLength(ECON.maxCards);
    expect(s.review.every((c) => c.status === 'new')).toBe(true);
  });

  it('expires sessions that went silent', () => {
    const s = newState();
    applyEvents(s, [{ t: 0, k: 'prompt', sid: 's', cwd: '/p' }]);
    expect(sweep(s, 60_000)).toBe(false);
    expect(sweep(s, 16 * 60_000)).toBe(true);
    expect(s.sessions.s.status).toBe('idle');
  });

  it('gives a daily bonus once a day, not on first launch', () => {
    const s = newState();
    const day1 = new Date(2026, 10, 1, 9).getTime();
    expect(grantDaily(s, day1)).toBe(0);
    expect(grantDaily(s, day1 + 3600_000)).toBe(0);
    expect(grantDaily(s, day1 + 26 * 3600_000)).toBe(5);
    expect(s.energy).toBe(15);
  });

  it('normalizeState falls back to safe defaults for corrupt primitive fields', () => {
    const s = normalizeState({
      offset: Number.NaN,
      energy: Number.POSITIVE_INFINITY,
      coins: 'bad' as any,
      seq: -5,
      lastDaily: 123 as any,
      learnDeck: null as any,
      bestStreak: Number.NaN,
      lastRecap: {} as any,
      xp: -10,
      best: { wpm: Number.NaN },
    });
    expect(s.offset).toBe(0);
    expect(s.energy).toBe(10);
    expect(s.coins).toBe(0);
    expect(s.seq).toBe(0);
    expect(s.lastDaily).toBe('');
    expect(s.learnDeck).toBe('all');
    expect(s.bestStreak).toBe(0);
    expect(s.lastRecap).toBe('');
    expect(s.xp).toBe(0);
    expect(s.best.wpm).toBe(0);
  });
});

describe('auto mode', () => {
  const cfg = { ...DEFAULT_CONFIG, style: 'review' as const };
  it('predicts from the same project first', () => {
    const h = [10, 20, 30].map((s) => ({ cwd: '/a', ms: s * 1000, t: 0 })).concat([100, 200, 300].map((s) => ({ cwd: '/b', ms: s * 1000, t: 0 })));
    expect(predictWait(h, '/a')).toBe(20_000);
    expect(predictWait(h, '/c')).toBe(65_000);
    expect(predictWait([], '/a')).toBeNull();
  });

  it('re-estimates a turn that has already run past the usual length', () => {
    const h = [30, 60, 90, 120, 600].map((s) => ({ cwd: '/a', ms: s * 1000, t: 0 }));
    expect(predictWait(h, '/a', 10_000)).toBe(90_000);
    // 100 s in: only the 120 s and 600 s turns lasted this long, so expect their median.
    expect(predictWait(h, '/a', 100_000)).toBe(360_000);
    // Longer than anything seen before: no honest estimate.
    expect(predictWait(h, '/a', 700_000)).toBeNull();
  });

  it('starts a brand-new user on the review tab, the heart of the product', () => {
    expect(chooseMode(newState(), cfg, null)).toBe('review');
  });

  it('reviews first, then flashcards for short waits, games for long ones', () => {
    const s = newState();
    const day1 = new Date(2026, 10, 1, 12).getTime();
    const day2 = new Date(2026, 10, 2, 12).getTime();
    applyEvents(s, [edit(1)]);
    expect(chooseMode(s, cfg, 300_000, day1)).toBe('review');
    applyVerdict(s, s.review[0].id, 'ok');
    expect(chooseMode(s, cfg, 20_000, day1)).toBe('learn');
    expect(chooseMode(s, cfg, 120_000, day1)).toBe('game');
    // Friday Ship's first shift of the day is free, so a long wait still gets a game…
    s.energy = 0;
    expect(chooseMode(s, cfg, 120_000, day1)).toBe('game');
    // …until it has been played and there is no energy left.
    s.fridayFree = localDay(day1);
    expect(chooseMode(s, cfg, 120_000, day1)).toBe('learn');
    // Next calendar day (via injected `now`): free shift is back.
    expect(chooseMode(s, cfg, 120_000, day2)).toBe('game');
  });

  it('while Claude waits for you, stays on review: your next message is the thing to do, not a game', () => {
    const s = newState();
    applyEvents(s, [edit(1), { t: 2, k: 'stop', sid: 's', cwd: '/p' } as any]);
    applyVerdict(s, s.review[0].id, 'ok');
    expect(s.sessions.s.status).toBe('idle');
    expect(chooseMode(s, cfg, 120_000)).toBe('review');
    expect(chooseMode(s, cfg, 20_000)).toBe('review');
  });
});

describe('diff rendering', () => {
  it('uses real line numbers from structuredPatch', () => {
    const d = cardDiff({ file: 'x', kind: 'edit', patch: [{ oldStart: 7, newStart: 7, lines: [' keep', '-old', '+new', '+more'] }] });
    expect(d.map((x) => [x.type, x.no])).toEqual([
      ['hunk', undefined],
      ['ctx', 7],
      ['del', 8],
      ['add', 8],
      ['add', 9],
    ]);
  });
  it('diffs raw old/new strings', () => {
    const d = cardDiff({ file: 'x', kind: 'edit', hunks: [{ old: 'a\nb\nc', new: 'a\nB\nc' }] });
    expect(d.filter((x) => x.type === 'del').map((x) => x.text)).toEqual(['b']);
    expect(d.filter((x) => x.type === 'add').map((x) => x.text)).toEqual(['B']);
  });
});

describe('test detection', () => {
  it.each([
    ['npm test', true],
    ['npm run test -- --watch=false', true],
    ['pnpm test', true],
    ['npx vitest run', true],
    ['cd api && pytest -q tests/', true],
    ['python -m pytest', true],
    ['go test ./...', true],
    ['cargo test', true],
    ['./gradlew test', true],
    ['git status', false],
    ['cat pytest.ini', false],
    ['npm install', false],
  ])('%s → %s', (cmd, expected) => expect(isTestCommand(cmd)).toBe(expected));

  it.each([
    // pnpm / yarn / bun run a package's own binaries directly, and monorepos pick a package first.
    ['pnpm vitest run', true],
    ['pnpm exec jest', true],
    ['yarn jest --ci', true],
    ['bun vitest', true],
    ['pnpm -r test', true],
    ['pnpm --filter api test', true],
    ['pnpm -F api test', true],
    ['pnpm --filter=api test', true],
    ['npm -w packages/core test', true],
    ['npm --prefix web run test', true],
    ['yarn --cwd web test', true],
    // Other ecosystems.
    ['bundle exec rspec spec/models', true],
    ['python manage.py test', true],
    ['python3 manage.py test accounts', true],
    ['mix test', true],
    ['swift test', true],
    ['flutter test', true],
    ['dart test', true],
    // Not test runs.
    ['pnpm add -D vitest', false],
    ['yarn add jest', false],
    ['pnpm --filter api build', false],
    ['npm -w packages/core run build', false],
    ['bundle install', false],
    ['bundle exec rails server', false],
    ['python manage.py migrate', false],
    ['mix deps.get', false],
    ['swift build', false],
    ['flutter run', false],
    ['dart pub get', false],
  ])('package managers and other ecosystems: %s → %s', (cmd, expected) => expect(isTestCommand(cmd)).toBe(expected));

  it.each([
    ['Tests: 1 failed, 4 passed, 5 total', 'fail'],
    ['Tests: 5 passed, 5 total', 'pass'],
    ['===== 12 passed in 0.31s =====', 'pass'],
    ['FAILED tests/test_x.py::test_a - assert 1 == 2\n1 failed', 'fail'],
    ['ok  \tgithub.com/x/y\t0.012s', 'pass'],
    ['--- FAIL: TestX (0.00s)', 'fail'],
    ['test result: ok. 3 passed; 0 failed', 'pass'],
    ['Ran 4 tests in 0.001s\n\nOK', 'pass'],
    ['0 failed, 3 passed', 'pass'],
    // node --test: the spec reporter in a terminal, TAP when piped (as Claude's Bash tool does).
    ['✔ adds up (0.9ms)\nℹ tests 4\nℹ suites 0\nℹ pass 4\nℹ fail 0\nℹ cancelled 0', 'pass'],
    ['✖ test\\cart.test.js (81ms)\nℹ tests 1\nℹ pass 0\nℹ fail 1', 'fail'],
    ['# tests 3\n# suites 0\n# pass 3\n# fail 0\n# cancelled 0', 'pass'],
    ['not ok 2 - totals\n# tests 3\n# pass 2\n# fail 1', 'fail'],
    // bun test
    [' 4 pass\n 0 fail\n 6 expect() calls\nRan 4 tests across 1 file. [21.00ms]', 'pass'],
    ['(fail) cart > totals [0.40ms]\n 3 pass\n 1 fail\nRan 4 tests across 1 file.', 'fail'],
    ['something else', 'unknown'],
    // A count in a test's name or in what the code logs is not the result (each of these passed).
    ['✓ returns 2 errors for bad input\n Tests  5 passed (5)', 'pass'],
    ['logged 1 error (expected)\n12 passed in 0.31s', 'pass'],
    ['client_test.go:12: got 3 errors\nok  \tgithub.com/x/y\t0.012s', 'pass'],
    // ...and in a summary it is, whatever comes before it.
    ['===== 1 error in 0.52s =====', 'fail'],
    ['5 passed, 2 errors in 0.52s', 'fail'],
    [' Test Files  1 passed (1)\n      Tests  5 passed (5)\n     Errors  1 error', 'fail'],
    ['3 examples, 1 failure', 'fail'],
    ['12 runs, 30 assertions, 1 failures, 0 errors, 0 skips', 'fail'],
    ['2 examples, 0 failures, 1 error occurred outside of examples', 'fail'],
    ['Summary [0.5s] 5 tests run: 4 passed, 1 failed, 0 skipped', 'fail'],
    ['web:test:   5 passing (8ms)\nweb:test:   1 failing', 'fail'],
    ['  1 failed\n    [chromium] › a.spec.ts\n  4 passed (3.1s)', 'fail'],
    ['3 tests completed, 1 failed', 'fail'],
    ['\x1b[31m  1 failing\x1b[0m\n\x1b[32m  5 passing\x1b[0m', 'fail'],
    ['compiling: 2 errors', 'fail'],
    // From real runners (2026-12-08 evaluation): skipped-only or empty runs passed nothing.
    ['  0 passing (2ms)\n  1 pending', 'unknown'],
    ['Ran 1 test in 0.000s\n\nOK (skipped=1)', 'unknown'],
    ['Ran 0 tests in 0.000s\n\nOK', 'unknown'],
    ['Ran 3 tests in 0.001s\n\nOK (skipped=1)', 'pass'],
    // TAP from vitest or mocha, a mocha file that throws while loading, node's dot reporter.
    ['TAP version 13\n1..2\nok 1 - adds\nnot ok 2 - totals', 'fail'],
    ['Error: Cannot find module ./cart\nException during run: Error: Cannot find module', 'fail'],
    ['..X\nFailed tests:\n\n✖ totals (1ms)', 'fail'],
    // pytest -qq prints only the progress line.
    ['..s.                                                    [100%]', 'pass'],
  ])('%s → %s', (out, expected) => expect(testOutcome(out)).toBe(expected));

  it.each([
    // node's built-in runner, recognised only by node's own --test flag.
    ['node --test', true],
    ['node --test test/', true],
    ['node --test-reporter=spec --test tests/cart.test.js', true],
    ['node --test 2>&1 | tail -5', true],
    ['node script.js --test', false],
    ['node build.js', false],
    // A time limit in front of a runner.
    ['timeout 8 npx vitest --watch', true],
    ['timeout 30s npm test', true],
    ['timeout 5 node server.js', false],
  ])('%s → %s', (cmd, expected) => expect(isTestCommand(cmd)).toBe(expected));
});

describe('spaced repetition', () => {
  it('moves cards between boxes and serves due cards first', () => {
    const now = 1_000_000;
    let e = rate(undefined, 'good', now);
    expect(e.box).toBe(1);
    e = rate(e, 'easy', now);
    expect(e.box).toBe(3);
    e = rate(e, 'again', now);
    expect(e.box).toBe(0);
    const srs = { a: { box: 1, due: now - 10, seen: 1 }, b: { box: 2, due: now + 10_000, seen: 1 } };
    expect(nextCard(['a', 'b', 'c'], srs, now)).toEqual({ id: 'a', isNew: false });
    expect(nextCard(['b', 'c'], srs, now)).toEqual({ id: 'c', isNew: true });
    expect(nextCard(['b'], srs, now)).toBeNull();
  });
});

describe('AI deck parsing', () => {
  it('extracts the JSON array even with chatter around it', () => {
    const out = 'Sure! Here you go:\n```json\n[{"q":"What is X?","a":"X is Y."},{"q":"","a":"skip me"}]\n```';
    expect(parseCards(out)).toEqual([{ q: 'What is X?', a: 'X is Y.' }]);
    expect(() => parseCards('no cards')).toThrow();
  });

  // Ways models were seen to break the JSON (2026-12-08 evaluation): each used to fail the whole deck.
  it.each([
    ['prose with its own brackets first', 'See note [3] below.\n[{"q":"A?","a":"a."},{"q":"B?","a":"b."}]'],
    ['a trailing comma', '[{"q":"A?","a":"a."},{"q":"B?","a":"b."},]'],
    ['a raw line break inside an answer', '[{"q":"A?","a":"first line\nsecond line"},{"q":"B?","a":"b."}]'],
    ['brackets inside a question', '[{"q":"What is arr[0]?","a":"a."},{"q":"B?","a":"b."}]'],
    ['an answer cut off by the model (claude -p cannot say so)', '[{"q":"A?","a":"a."},{"q":"B?","a":"b."},{"q":"C?","a":"unfini'],
  ])('reads the cards despite %s', (_why, text) => {
    const cards = parseCards(text);
    expect(cards.length).toBeGreaterThanOrEqual(2);
    expect(cards[0].q).toMatch(/A\?|arr\[0\]/);
  });

  it('wholeCards rescues a truncated array preceded by prose brackets and raw newlines', () => {
    const text = 'See [note 1] first.\n[{"q":"Q1?","a":"line 1\nline 2"},{"q":"Q2?","a":"unfin';
    expect(wholeCards(text)).toEqual([{ q: 'Q1?', a: 'line 1\nline 2' }]);
  });

  it('tidies the cards: no bold or fences, paired backticks kept for code, repeats and extras dropped', async () => {
    const { tidy } = await import('../src/learn/generate.js');
    const out = tidy(
      [
        { q: 'What does **`retry`** do?', a: 'It calls `fn` again.' },
        { q: 'What does `retry` do?', a: 'Same question again.' },
        { q: 'Why `x?', a: 'An unpaired ` is dropped.' },
        { q: 'Third?', a: 'c.' },
        { q: 'Fourth?', a: 'd.' },
      ],
      3,
    );
    expect(out).toEqual([
      { q: 'What does `retry` do?', a: 'It calls `fn` again.' },
      { q: 'Why x?', a: 'An unpaired is dropped.' },
      { q: 'Third?', a: 'c.' },
    ]);
  });
});
