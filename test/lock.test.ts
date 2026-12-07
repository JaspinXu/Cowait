import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { acquireLock, lockHolder, releaseLock, touchLock } from '../src/engine/store.js';
import { tempHome } from './helpers.js';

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
});
