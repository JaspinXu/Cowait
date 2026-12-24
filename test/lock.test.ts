import { describe, it, expect, beforeEach } from 'vitest';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildSync } from 'esbuild';
import { acquireLock, clearLock, lockHolder, releaseLock, touchLock } from '../src/engine/store.js';
import { tempDir, tempHome } from './helpers.js';

/** A process that is certainly alive and is not this one: the test runner that started this worker. */
const otherLivePid = process.ppid;

let home: string;
const lockFile = () => path.join(home, 'panel.lock');
const writeLock = (pid: number, ageMs: number) => {
  fs.writeFileSync(lockFile(), JSON.stringify({ pid, t: Date.now() - ageMs }));
  const at = new Date(Date.now() - ageMs);
  fs.utimesSync(lockFile(), at, at);
};

beforeEach(() => {
  home = tempHome();
});

describe('panel lock', () => {
  it('refuses while another live panel keeps its lock fresh', () => {
    writeLock(otherLivePid, 2000);
    expect(acquireLock()).toEqual({ ok: false, pid: otherLivePid });
    expect(lockHolder()).toBe(otherLivePid);
  });

  it('ignores a lock nobody has refreshed for over 30 s, even if its PID now belongs to a live process', () => {
    // The panel was killed (pane closed: no exit handler) and Windows handed its PID to another program.
    writeLock(otherLivePid, 60_000);
    expect(acquireLock()).toEqual({ ok: true });
    expect(JSON.parse(fs.readFileSync(lockFile(), 'utf8')).pid).toBe(process.pid);
    releaseLock();
    expect(fs.existsSync(lockFile())).toBe(false);
    writeLock(otherLivePid, 60_000);
    expect(lockHolder()).toBeNull(); // what `cowait split` asks before opening a pane
  });

  it('still ignores a fresh lock whose process is gone', () => {
    writeLock(2 ** 22 + 12345, 0); // not a running PID
    expect(lockHolder()).toBeNull();
    expect(acquireLock()).toEqual({ ok: true });
  });

  it('the running panel refreshes its own lock, and never anyone else’s', () => {
    expect(acquireLock()).toEqual({ ok: true });
    const old = new Date(Date.now() - 60_000);
    fs.utimesSync(lockFile(), old, old);
    touchLock();
    expect(Date.now() - fs.statSync(lockFile()).mtimeMs).toBeLessThan(10_000);

    writeLock(otherLivePid, 60_000);
    touchLock();
    expect(Date.now() - fs.statSync(lockFile()).mtimeMs).toBeGreaterThan(50_000);
  });

  it('waits for a lock that is still being written instead of taking it away', async () => {
    // Creating the file and filling it can be two steps: another panel may look in between.
    fs.writeFileSync(lockFile(), '');
    const fill = `console.log('up'); setTimeout(() => require('fs').writeFileSync(${JSON.stringify(lockFile())}, JSON.stringify({ pid: ${otherLivePid}, t: Date.now() })), 200)`;
    const p = spawn(process.execPath, ['-e', fill], { stdio: ['ignore', 'pipe', 'inherit'] });
    const gone = new Promise((r) => p.on('exit', r));
    await new Promise((r) => p.stdout.once('data', r));
    expect(acquireLock()).toEqual({ ok: false, pid: otherLivePid });
    await gone;
  });

  it('takes over a lock left empty by a panel that died writing it', () => {
    fs.writeFileSync(lockFile(), '');
    const at = new Date(Date.now() - 60_000);
    fs.utimesSync(lockFile(), at, at);
    expect(acquireLock()).toEqual({ ok: true });
  });

  it('never moves a running panel’s lock, not even for a moment', () => {
    // Taken aside and put back, there was an instant in which a third panel could make its own.
    writeLock(otherLivePid, 0);
    const { ino } = fs.statSync(lockFile());
    clearLock(lockFile());
    expect(lockHolder()).toBe(otherLivePid);
    expect(fs.statSync(lockFile()).ino).toBe(ino);
    writeLock(otherLivePid, 60_000);
    clearLock(lockFile());
    expect(fs.readdirSync(home).filter((f) => f.startsWith('panel.lock'))).toEqual([]);
  });

  it('only the panel holding the claim clears a dead lock; a claim left behind does not last', () => {
    writeLock(otherLivePid, 60_000);
    const claim = `${lockFile()}.takeover`;
    fs.writeFileSync(claim, '');
    clearLock(lockFile()); // another panel is at it
    expect(fs.existsSync(lockFile())).toBe(true);
    const at = new Date(Date.now() - 60_000);
    fs.utimesSync(claim, at, at); // it died there
    expect(acquireLock()).toEqual({ ok: true });
    expect(fs.existsSync(claim)).toBe(false);
  });

  it('allows only one winner when multiple processes race to acquire the lock', async () => {
    const dir = tempDir('lock-race-');
    const storeBundle = path.join(dir, 'store.mjs');
    buildSync({
      entryPoints: [path.resolve('src/engine/store.ts')],
      bundle: true,
      format: 'esm',
      platform: 'node',
      outfile: storeBundle,
    });
    const worker = path.join(dir, 'worker.mjs');
    fs.writeFileSync(
      worker,
      [
        `import { acquireLock, releaseLock } from ${JSON.stringify(pathToFileURL(storeBundle).href)};`,
        'const res = acquireLock();',
        'process.stdout.write(JSON.stringify({ pid: process.pid, res }) + "\\n");',
        'if (res.ok) {',
        '  setTimeout(() => { releaseLock(); process.exit(0); }, 400);',
        '}',
      ].join('\n'),
    );
    const runOne = () =>
      new Promise<{ pid: number; res: { ok: boolean; pid?: number } }>((resolve, reject) => {
        const p = spawn(process.execPath, [worker], {
          env: { ...process.env, COWAIT_HOME: home },
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        let out = '';
        let err = '';
        p.stdout.on('data', (c) => (out += String(c)));
        p.stderr.on('data', (c) => (err += String(c)));
        p.on('error', reject);
        p.on('exit', (code) => {
          if (code !== 0) return reject(new Error(`worker exit ${code}: ${err}`));
          try {
            resolve(JSON.parse(out.trim()));
          } catch (e) {
            reject(new Error(`bad output ${out}: ${String(e)}`));
          }
        });
      });
    const results = await Promise.all([runOne(), runOne(), runOne(), runOne()]);
    const winners = results.filter((r) => r.res.ok);
    const losers = results.filter((r) => !r.res.ok);
    expect(winners).toHaveLength(1);
    expect(losers).toHaveLength(3);
    for (const loser of losers) expect(loser.res.pid).toBe(winners[0].pid);
  });
});
