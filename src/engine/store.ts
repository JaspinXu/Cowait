/** Disk I/O for the panel: state file, incremental event reading, log rotation, single-instance lock. */
import fs from 'node:fs';
import { paths } from '../paths.js';
import { ensureDir, readJson, writeJsonAtomic } from '../fsutil.js';
import type { IEvent } from '../events.js';
import { normalizeState, type State } from './state.js';
import { dataDir } from '../paths.js';

export function loadState(): State {
  return normalizeState(readJson<Partial<State> | null>(paths.state(), null));
}

export function saveState(s: State): void {
  writeJsonAtomic(paths.state(), s);
}

/** The most the panel reads from the log in one poll: a big backlog drains over a few polls. */
export const READ_MAX = 4 * 1024 * 1024;
/** The hook starts a new log past this size (see hook.ts), so an old file's unread tail is at most this. */
const PREV_MAX = 8 * 1024 * 1024;

function sizeOf(file: string): number {
  try {
    return fs.statSync(file).size;
  } catch {
    return 0;
  }
}

function parseLines(buf: Buffer): IEvent[] {
  const events: IEvent[] = [];
  for (const line of buf.toString('utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      events.push(JSON.parse(line));
    } catch {
      /* skip corrupt line */
    }
  }
  return events;
}

/** The byte just before `offset`: a saved position always sits right after a newline. */
function endsLine(file: string, offset: number): boolean {
  if (offset === 0) return true;
  try {
    const fd = fs.openSync(file, 'r');
    try {
      const b = Buffer.alloc(1);
      return fs.readSync(fd, b, 0, 1, offset - 1) === 1 && b[0] === 0x0a;
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return false;
  }
}

/**
 * Complete lines of `file` from `offset`, at most `max` bytes. A chunk that holds no line end at
 * all is a line too long to be an event: step over it.
 */
function readChunk(file: string, offset: number, max: number): { events: IEvent[]; offset: number } {
  const size = sizeOf(file);
  if (size <= offset) return { events: [], offset };
  const fd = fs.openSync(file, 'r');
  try {
    const len = Math.min(size - offset, max);
    const buf = Buffer.alloc(len);
    const n = fs.readSync(fd, buf, 0, len, offset);
    const lastNl = buf.subarray(0, n).lastIndexOf(0x0a);
    if (lastNl >= 0) return { events: parseLines(buf.subarray(0, lastNl)), offset: offset + lastNl + 1 };
    if (n < max) return { events: [], offset }; // a line is still being written
    for (let at = offset + n; at < size; at += buf.length) {
      const m = fs.readSync(fd, buf, 0, buf.length, at);
      const nl = buf.subarray(0, m).indexOf(0x0a);
      if (nl >= 0) return { events: [], offset: at + nl + 1 };
      if (m === 0) break;
    }
    return { events: [], offset };
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Read complete lines appended to the event log since `offset`, at most `max` bytes at a time.
 * A log started afresh (the hook moved a full one to events.1.jsonl, or it was deleted) shows as a
 * file shorter than `offset`, or one whose byte before `offset` is not a line end: then the unread
 * tail of events.1.jsonl is read once if it is small, and the new file from its start.
 */
export function readNewEvents(offset: number, max = READ_MAX): { events: IEvent[]; offset: number } {
  const file = paths.events();
  const size = sizeOf(file);
  if (size === offset) return { events: [], offset };
  if (size < offset || !endsLine(file, offset)) {
    const prev = paths.eventsPrev();
    const rest = sizeOf(prev) - offset;
    // Only the file our position belongs to, and only if that is cheap; else catch up from the top.
    const events = offset > 0 && rest > 0 && rest <= PREV_MAX && endsLine(prev, offset) ? readChunk(prev, offset, PREV_MAX).events : [];
    return { events, offset: 0 };
  }
  return readChunk(file, offset, max);
}

const ROTATE_BYTES = 2 * 1024 * 1024;

/**
 * Keep the log small. Only called when every session is idle: rename the file away,
 * fold in anything appended since the last read, then drop it.
 */
export function rotateIfLarge(offset: number): { events: IEvent[]; rotated: boolean } {
  const file = paths.events();
  let size = 0;
  try {
    size = fs.statSync(file).size;
  } catch {
    return { events: [], rotated: false };
  }
  if (size < ROTATE_BYTES || offset < size) return { events: [], rotated: false };
  const old = `${file}.${Date.now()}.old`;
  try {
    fs.renameSync(file, old);
  } catch {
    return { events: [], rotated: false };
  }
  let events: IEvent[] = [];
  try {
    // Only what was appended since the last read (a few lines at most), never the whole file.
    const rest = sizeOf(old) - offset;
    if (rest > 0 && rest <= PREV_MAX) {
      const fd = fs.openSync(old, 'r');
      try {
        const buf = Buffer.alloc(rest);
        const n = fs.readSync(fd, buf, 0, rest, offset);
        events = parseLines(buf.subarray(0, n));
      } finally {
        fs.closeSync(fd);
      }
    }
  } catch {
    /* ignore */
  }
  // Everything is folded in (and saved right away): neither file is needed any more.
  for (const f of [old, paths.eventsPrev()]) fs.rmSync(f, { force: true });
  return { events, rotated: true };
}

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e: any) {
    return e?.code === 'EPERM';
  }
}

/** A running panel touches its lock this often (touchLock)... */
export const LOCK_BEAT_MS = 10_000;
/** ...so a lock untouched for longer was left by a panel that was killed (its pane closed). */
const LOCK_STALE_MS = 30_000;

/**
 * PID of another panel that holds the lock for this data folder, or null. Freshness comes first:
 * a killed panel's PID can soon belong to an unrelated program (Windows reuses PIDs quickly).
 */
export function lockHolder(): number | null {
  const file = paths.lock();
  let age: number;
  try {
    age = Date.now() - fs.statSync(file).mtimeMs;
  } catch {
    return null;
  }
  const cur = readJson<{ pid?: number }>(file, {});
  if (!cur.pid || cur.pid === process.pid || age > LOCK_STALE_MS) return null;
  return pidAlive(cur.pid) ? cur.pid : null;
}

/** Only one panel may consume events at a time, otherwise rewards would be counted twice. */
export function acquireLock(): { ok: true } | { ok: false; pid: number } {
  ensureDir(dataDir());
  const holder = lockHolder();
  if (holder) return { ok: false, pid: holder };
  writeJsonAtomic(paths.lock(), { pid: process.pid, t: Date.now() });
  return { ok: true };
}

/** The heartbeat that keeps our lock fresh (see lockHolder). Leaves another panel's lock alone. */
export function touchLock(): void {
  const file = paths.lock();
  if (readJson<{ pid?: number }>(file, {}).pid !== process.pid) return;
  try {
    const now = new Date();
    fs.utimesSync(file, now, now);
  } catch {
    /* removed meanwhile, or a read-only folder */
  }
}

export function releaseLock(): void {
  const cur = readJson<{ pid?: number }>(paths.lock(), {});
  if (cur.pid === process.pid) {
    try {
      fs.unlinkSync(paths.lock());
    } catch {
      /* ignore */
    }
  }
}
