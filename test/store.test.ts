import { describe, it, expect, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { chooseDeck, currentState, loadState, openState, requestQuit, saveState, takeDeckRequest, takeQuitRequest } from '../src/engine/store.js';
import { newState } from '../src/engine/state.js';
import { writeJsonAtomic } from '../src/fsutil.js';
import { tempHome } from './helpers.js';

let home: string;
beforeEach(() => {
  home = tempHome();
});

/** Weeks of play: what a power cut must not take away. */
function progress() {
  const s = newState();
  Object.assign(s, { xp: 9000, level: 14, bestStreak: 30, energy: 77, coins: 1234, onboarded: true, offset: 265 });
  s.achievements = { first_review: 1 };
  return s;
}

const damage: Record<string, (b: Buffer) => Buffer> = {
  truncated: (b) => b.subarray(0, Math.floor(b.length * 0.6)),
  'zero-filled': (b) => Buffer.alloc(b.length), // NTFS after a power cut: the right size, all NULs
  empty: () => Buffer.alloc(0),
};

const leftovers = (dir: string) => fs.readdirSync(dir).filter((f) => f.endsWith('.tmp'));

describe('a damaged state.json', () => {
  for (const [how, hurt] of Object.entries(damage)) {
    it(`(${how}) is set aside and the last good copy is used, not a fresh start`, () => {
      const file = path.join(home, 'state.json');
      saveState(progress());
      saveState(progress()); // the second save keeps the first as state.json.bak
      const bad = hurt(fs.readFileSync(file));
      fs.writeFileSync(file, bad);

      // Commands and the status line fall back to the backup and change nothing on disk.
      expect(loadState().xp).toBe(9000);
      expect(fs.readFileSync(file).equals(bad)).toBe(true);

      // The panel's start keeps the damaged bytes aside and carries on from the backup.
      const { state, recovered } = openState();
      expect(state.xp).toBe(9000);
      expect(state.onboarded).toBe(true);
      expect(state.offset).toBe(265); // the event log is not replayed from the start
      expect(recovered?.from).toBe('backup');
      const kept = fs.readdirSync(home).filter((f) => f.startsWith('state.json.corrupt-'));
      expect(kept).toHaveLength(1);
      expect(fs.readFileSync(path.join(home, kept[0])).equals(bad)).toBe(true);
    });
  }

  it('without a backup starts over, but still keeps the damaged file and says so', () => {
    const file = path.join(home, 'state.json');
    fs.writeFileSync(file, '{"xp": 90');
    const { state, recovered } = openState();
    expect(state.xp).toBe(0);
    expect(recovered?.from).toBe('none');
    expect(fs.readdirSync(home).some((f) => f.startsWith('state.json.corrupt-'))).toBe(true);
  });

  it('a missing file is a first run, nothing to recover', () => {
    const { state, recovered } = openState();
    expect(state.onboarded).toBe(false);
    expect(recovered).toBeUndefined();
  });
});

describe('stats and report while the panel is closed', () => {
  const hookEvents = (t: number) =>
    [
      { t, k: 'prompt', sid: 's', cwd: '/p', p: 'afternoon work' },
      { t: t + 1, k: 'tool', sid: 's', cwd: '/p', tool: 'Edit', edit: { file: '/p/a.ts', kind: 'edit', hunks: [{ old: 'a', new: 'b' }] } },
      { t: t + 2, k: 'stop', sid: 's', cwd: '/p' },
    ]
      .map((e) => JSON.stringify(e))
      .join('\n') + '\n';

  it('include what the hook logged since the panel last ran, without saving anything', () => {
    saveState(newState());
    fs.writeFileSync(path.join(home, 'events.jsonl'), hookEvents(Date.now() - 60_000));
    const before = fs.readFileSync(path.join(home, 'state.json'));
    const s = currentState();
    expect(s.totals).toMatchObject({ turns: 1, cards: 1 });
    expect(s.review.map((c) => c.file)).toEqual(['/p/a.ts']);
    // Read-only: the panel still folds these events in (and pays for them) when it next opens.
    expect(fs.readFileSync(path.join(home, 'state.json')).equals(before)).toBe(true);
    expect(loadState().offset).toBe(0);
  });

  it('`cowait stats` and `cowait report` show them', () => {
    const cli = path.resolve(__dirname, '../dist/cli.js');
    fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({ lang: 'en' }));
    fs.writeFileSync(path.join(home, 'events.jsonl'), hookEvents(Date.now() - 60_000));
    const run = (...args: string[]) => spawnSync(process.execPath, [cli, ...args], { env: { ...process.env, COWAIT_HOME: home }, encoding: 'utf8' }).stdout;
    const stats = run('stats');
    expect(stats).toContain('Claude turns 1');
    // No Code Sprint record yet: no "best 0 WPM".
    expect(stats).toMatch(/Code Sprints 0\r?\n/);
    expect(run('report', '--md', '--out', path.join(home, 'r.md'))).toContain('Claude worked 1 turns and changed 1 files');
    expect(fs.existsSync(path.join(home, 'state.json'))).toBe(false);
  });

  it('currentState drains rotated logs (events.1.jsonl + events.jsonl) and backlogs past READ_MAX', () => {
    const t0 = Date.now() - 120_000;
    const first = JSON.stringify({ t: t0, k: 'prompt', sid: 's1', cwd: '/p', p: 'turn 1' }) + '\n';
    const second = JSON.stringify({ t: t0 + 1, k: 'tool', sid: 's1', cwd: '/p', tool: 'Edit', edit: { file: '/p/old.ts', kind: 'edit', hunks: [{ old: 'a', new: 'b' }] } }) + '\n';
    const stop1 = JSON.stringify({ t: t0 + 2, k: 'stop', sid: 's1', cwd: '/p' }) + '\n';
    const s0 = newState();
    s0.offset = Buffer.byteLength(first);
    s0.logHead = null; // saved by an older version: found by its position
    saveState(s0);
    // Hook rotated the old log after appending second + stop1, then wrote a new turn into events.jsonl.
    fs.writeFileSync(path.join(home, 'events.1.jsonl'), first + second + stop1);
    const pad = 'x'.repeat(2048);
    // Backlog larger than READ_MAX (4 MB) so currentState must loop multiple chunks.
    const filler = (JSON.stringify({ t: t0 + 10, k: 'tool', sid: 's2', cwd: '/p', tool: 'Read', p: pad }) + '\n').repeat(2200);
    const tail =
      JSON.stringify({ t: t0 + 20, k: 'prompt', sid: 's2', cwd: '/p', p: 'turn 2' }) +
      '\n' +
      JSON.stringify({ t: t0 + 21, k: 'tool', sid: 's2', cwd: '/p', tool: 'Edit', edit: { file: '/p/new.ts', kind: 'edit', hunks: [{ old: 'x', new: 'y' }] } }) +
      '\n' +
      JSON.stringify({ t: t0 + 22, k: 'stop', sid: 's2', cwd: '/p' }) +
      '\n';
    fs.writeFileSync(path.join(home, 'events.jsonl'), filler + tail);
    expect(fs.statSync(path.join(home, 'events.jsonl')).size).toBeGreaterThan(4 * 1024 * 1024);

    const s = currentState();
    expect(s.review.map((c) => c.file)).toEqual(['/p/old.ts', '/p/new.ts']);
    expect(s.totals.turns).toBe(2);
  });
});

describe('saving', () => {
  it('never rewrites the file in place while someone is reading it', () => {
    const file = path.join(home, 'x.json');
    writeJsonAtomic(file, { v: 'old' });
    const fd = fs.openSync(file, 'r'); // the status line, a backup tool, an antivirus scan…
    let threw: any;
    try {
      writeJsonAtomic(file, { v: 'new' });
    } catch (e) {
      threw = e;
    }
    // The reader keeps the complete old file: it never sees a truncated, half-written one.
    const buf = Buffer.alloc(100);
    const n = fs.readSync(fd, buf, 0, 100, 0);
    fs.closeSync(fd);
    expect(buf.subarray(0, n).toString()).toBe('{"v":"old"}');
    // Windows refuses to replace an open file: after retrying, the save reports it failed and
    // leaves the old file and no temp file behind. Elsewhere the rename simply works.
    if (process.platform === 'win32') {
      expect(threw?.code).toMatch(/EPERM|EBUSY|EACCES/);
      expect(fs.readFileSync(file, 'utf8')).toBe('{"v":"old"}');
    } else {
      expect(threw).toBeUndefined();
      expect(fs.readFileSync(file, 'utf8')).toBe('{"v":"new"}');
    }
    expect(leftovers(home)).toEqual([]);
  });

  it('waits for a reader that lets go a moment later, then replaces the file whole', async () => {
    const file = path.join(home, 'x.json');
    writeJsonAtomic(file, { v: 'old' });
    // Another process opens the file, holds it for 150 ms, then reads what it has open.
    const reader = spawn(
      process.execPath,
      [
        '-e',
        `const fs=require('fs');const fd=fs.openSync(process.argv[1],'r');process.stdout.write('ready\\n');` +
          `setTimeout(()=>{const b=Buffer.alloc(100);const n=fs.readSync(fd,b,0,100,0);fs.closeSync(fd);process.stdout.write(b.subarray(0,n).toString())},150)`,
        file,
      ],
      { stdio: ['ignore', 'pipe', 'inherit'] },
    );
    let out = '';
    reader.stdout.on('data', (d) => (out += d));
    await new Promise<void>((res) => {
      const check = () => (out.includes('ready') ? res() : setTimeout(check, 5));
      check();
    });
    writeJsonAtomic(file, { v: 'new' });
    await new Promise((res) => reader.on('exit', res));
    expect(out).toBe('ready\n{"v":"old"}');
    expect(fs.readFileSync(file, 'utf8')).toBe('{"v":"new"}');
    expect(leftovers(home)).toEqual([]);
  });

  it('a save that cannot happen throws and leaves no temp file', () => {
    const file = path.join(home, 'state.json');
    fs.mkdirSync(file); // anything that makes the final rename fail for good
    expect(() => writeJsonAtomic(file, { v: 1 })).toThrow();
    expect(leftovers(home)).toEqual([]);
  });
});

describe('a state.json another program has open', () => {
  /** Reads of `target` fail with `code` until `ms` have passed (an antivirus scan, the status line). */
  const lockFor = (target: string, ms: number, code = 'EBUSY') => {
    const real = fs.readFileSync;
    const until = Date.now() + ms;
    return vi.spyOn(fs, 'readFileSync').mockImplementation(((p: any, ...rest: any[]) => {
      if (path.resolve(String(p)) === path.resolve(target) && Date.now() < until) {
        throw Object.assign(new Error(`${code}: resource busy or locked`), { code });
      }
      return (real as any)(p, ...rest);
    }) as any);
  };

  it('is waited for, not set aside as damaged', () => {
    const file = path.join(home, 'state.json');
    saveState(progress());
    saveState(progress());
    const spy = lockFor(file, 400);
    try {
      const { state, recovered } = openState();
      expect(recovered).toBeUndefined();
      expect(state.xp).toBe(9000);
    } finally {
      spy.mockRestore();
    }
    expect(fs.readdirSync(home).some((f) => f.startsWith('state.json.corrupt-'))).toBe(false);
  });

  it('that stays locked stops the panel instead of replacing it with the backup', () => {
    const file = path.join(home, 'state.json');
    saveState(progress());
    const spy = lockFor(file, 60_000, 'EPERM');
    try {
      expect(() => openState()).toThrow(/state\.json/);
    } finally {
      spy.mockRestore();
    }
    expect(fs.readdirSync(home).some((f) => f.startsWith('state.json.corrupt-'))).toBe(false);
    expect(loadState().xp).toBe(9000);
  }, 15_000);

  it('a deck request that cannot be read yet stays for the next look', () => {
    chooseDeck('rust');
    const file = path.join(home, 'deck-request.json');
    const spy = lockFor(file, 60_000);
    try {
      expect(takeDeckRequest()).toBeNull();
    } finally {
      spy.mockRestore();
    }
    expect(fs.existsSync(file)).toBe(true);
    expect(takeDeckRequest()).toBe('rust');
    expect(fs.existsSync(file)).toBe(false);
  });
});

describe('a quit request (cowait close)', () => {
  it('is taken by the panel it names, once', () => {
    requestQuit(process.pid);
    expect(takeQuitRequest()).toBe(true);
    expect(takeQuitRequest()).toBe(false);
  });

  it('left for an earlier panel is thrown away and never closes this one', () => {
    requestQuit(process.pid + 1);
    expect(takeQuitRequest()).toBe(false);
    expect(fs.existsSync(path.join(home, 'panel.quit'))).toBe(false);
  });
});
