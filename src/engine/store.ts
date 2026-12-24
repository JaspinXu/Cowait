/** Disk I/O for the panel: state file, incremental event reading, log rotation, single-instance lock. */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../paths.js';
import { ensureDir, isBusy, parseJson, pause, privateMode, readJson, writeJsonAtomic } from '../fsutil.js';
import type { IEvent } from '../events.js';
import { normalizeState, type State } from './state.js';
import { applyEvents, sweep } from './reducer.js';
import { dataDir } from '../paths.js';

/** The last good state, refreshed on every save: what a damaged state.json is restored from. */
const backupOf = (file: string) => file + '.bak';

/** Read a state file: its contents, 'missing', or 'bad' (truncated, empty, zero-filled, unreadable). */
/** 'locked': another program has the file open (Windows), which says nothing about its contents. */
type Read = Partial<State> | 'missing' | 'bad' | 'locked';

function readStateFile(file: string): Read {
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e: any) {
    return e?.code === 'ENOENT' ? 'missing' : isBusy(e) ? 'locked' : 'bad';
  }
  try {
    const raw = parseJson<unknown>(text);
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Partial<State>) : 'bad';
  } catch {
    return 'bad';
  }
}

/**
 * A file another program has open (an antivirus scan, the status line) is waited for, up to
 * `waitMs`; a damaged one gets one more try a moment later (it may have been caught mid-save).
 */
function readPatiently(file: string, waitMs: number): Read {
  let r = readStateFile(file);
  for (let waited = 0, step = 20; r === 'locked' && waited < waitMs; waited += step, step = Math.min(step * 2, 250)) {
    pause(step);
    r = readStateFile(file);
  }
  if (r === 'bad') {
    pause(50);
    r = readStateFile(file);
  }
  return r;
}

/** How long the panel's start waits for a state.json that another program has open. */
const LOCK_WAIT_MS = 3000;

/**
 * For commands and the status line: read-only. A damaged file falls back to the backup in memory;
 * nothing on disk changes (the panel may be saving at this very moment).
 */
export function loadState(): State {
  const raw = readPatiently(paths.state(), 500);
  if (raw === 'missing') return normalizeState(null);
  if (typeof raw === 'object') return normalizeState(raw);
  const bak = readStateFile(backupOf(paths.state()));
  return normalizeState(typeof bak === 'object' ? bak : null);
}

/**
 * For `cowait stats` and `cowait report`: the saved state plus whatever the hook logged since the
 * panel last ran, folded into a copy. Nothing is saved and the saved offset does not move, so the
 * panel still folds those events in (with their rewards and alerts) when it next opens.
 */
export function currentState(now = Date.now()): State {
  const s = loadState();
  // Drain rotated logs (events.1.jsonl + events.jsonl) and backlogs larger than READ_MAX.
  for (let i = 0; i < 20; i++) {
    const { events, offset, logHead } = readNewEvents(s);
    if (!events.length && offset === s.offset && logHead === s.logHead) break;
    applyEvents(s, events);
    s.offset = offset;
    s.logHead = logHead;
  }
  sweep(s, now);
  return s;
}

const deckRequest = () => path.join(dataDir(), 'deck-request.json');

/**
 * `cowait learn` wrote a deck: make it the current one. It goes to the panel (the one running, or
 * the next to open) through a small file, never by editing state.json, which a running panel
 * would overwrite on its next save.
 */
export function chooseDeck(id: string): void {
  writeJsonAtomic(deckRequest(), { deck: id });
}

/** The deck `cowait learn` asked for, if any. The request is used up. */
export function takeDeckRequest(): string | null {
  const file = deckRequest();
  let raw: { deck?: unknown } | null = null;
  try {
    raw = parseJson(fs.readFileSync(file, 'utf8'));
  } catch (e: any) {
    // Missing: nothing asked. Open in another program (`cowait learn` writing it): look again next poll.
    if (e?.code === 'ENOENT' || isBusy(e)) return null;
  }
  try {
    fs.unlinkSync(file);
  } catch {
    /* gone already */
  }
  return typeof raw?.deck === 'string' ? raw.deck : null;
}

export interface Opened {
  state: State;
  /** state.json could not be read: where its bytes were kept, and what the panel carries on from. */
  recovered?: { from: 'backup' | 'none'; kept: string | null };
}

const stamp = (now: number) => {
  const d = new Date(now);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
};

/**
 * The panel's load (it holds the lock and saves right after). A damaged state.json is never
 * overwritten: its bytes move to state.json.corrupt-<time>, and the last good copy is used.
 */
export function openState(now = Date.now()): Opened {
  const file = paths.state();
  const raw = readPatiently(file, LOCK_WAIT_MS);
  if (raw === 'missing') return { state: normalizeState(null) };
  if (typeof raw === 'object') return { state: normalizeState(raw) };
  // Still open elsewhere: its contents are unknown, so neither set it aside nor save over it.
  if (raw === 'locked') throw new Error(`${file} is open in another program. Wait a moment and start the panel again.`);
  let kept: string | null = `${file}.corrupt-${stamp(now)}`;
  try {
    fs.renameSync(file, kept);
  } catch {
    try {
      fs.copyFileSync(file, kept);
    } catch {
      kept = null;
    }
  }
  const bak = readStateFile(backupOf(file));
  if (typeof bak === 'object') return { state: normalizeState(bak), recovered: { from: 'backup', kept } };
  return { state: normalizeState(null), recovered: { from: 'none', kept } };
}

export function saveState(s: State): void {
  writeJsonAtomic(paths.state(), s, false, { backup: backupOf(paths.state()) });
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

/** A position in the event log: which file, and how far into it. The state carries both. */
export type LogAt = Pick<State, 'offset' | 'logHead'>;

const HEAD_BYTES = 200;

/**
 * What tells one log file from the next, under whatever name: its first line, which carries a time
 * (as a hash; the line can hold the title of a turn). '' while there is no complete line.
 */
function headOf(file: string): string {
  try {
    const fd = fs.openSync(file, 'r');
    try {
      const b = Buffer.alloc(HEAD_BYTES);
      const n = fs.readSync(fd, b, 0, HEAD_BYTES, 0);
      const nl = b.subarray(0, n).indexOf(0x0a);
      if (nl < 0 && n < HEAD_BYTES) return '';
      return createHash('sha1').update(b.subarray(0, nl < 0 ? n : nl)).digest('hex').slice(0, 16);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return '';
  }
}

/** A position saved before `logHead` was: the file whose line ends there. */
function placeOf(offset: number, file: string, prev: string): LogAt {
  for (const f of [file, prev]) if (offset > 0 && sizeOf(f) >= offset && endsLine(f, offset)) return { offset, logHead: headOf(f) };
  return { offset: 0, logHead: headOf(file) || null };
}

/**
 * Read complete lines appended to the event log since `at`, at most `max` bytes at a time.
 * The hook moves a full log to events.1.jsonl and starts another. When the position is not in the
 * log there is now, that older file comes first: what is left of it, or all of it when it was
 * begun and filled while the panel was closed.
 */
export function readNewEvents(at: LogAt, max = READ_MAX): { events: IEvent[] } & LogAt {
  const file = paths.events();
  const prev = paths.eventsPrev();
  const now = headOf(file);
  let { offset, logHead } = at.logHead === null ? placeOf(at.offset, file, prev) : at;
  if (logHead !== null && logHead !== now) {
    const old = headOf(prev);
    if (old) {
      if (old !== logHead) offset = 0;
      const r = readChunk(prev, offset, max);
      if (r.offset !== offset) return { ...r, logHead: old };
      logHead = old;
    }
    if (!now) return { events: [], offset, logHead }; // the next log has not begun
    offset = 0;
  }
  // The same first line, but shorter or cut elsewhere: written again from the start.
  if (offset > sizeOf(file) || !endsLine(file, offset)) offset = 0;
  return { ...readChunk(file, offset, max), logHead: now || logHead };
}

const ROTATE_BYTES = 2 * 1024 * 1024;

/**
 * Keep the log small. Only called when every session is idle: rename the file away,
 * fold in anything appended since the last read, then drop it.
 */
export function rotateIfLarge({ offset, logHead }: LogAt): { events: IEvent[]; rotated: boolean } {
  const file = paths.events();
  let size = 0;
  try {
    size = fs.statSync(file).size;
  } catch {
    return { events: [], rotated: false };
  }
  if (size < ROTATE_BYTES || offset < size || logHead !== headOf(file)) return { events: [], rotated: false };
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

const quitRequest = () => path.join(dataDir(), 'panel.quit');

/** `cowait close` asks the panel holding the lock to quit, through a small file as chooseDeck does. */
export function requestQuit(pid: number): void {
  writeJsonAtomic(quitRequest(), { pid });
}

/** Whether a quit request is still waiting for the panel to take it. */
export function quitRequested(): boolean {
  return fs.existsSync(quitRequest());
}

/** `cowait close` gave up waiting, or was never needed: no request is left for a later panel. */
export function dropQuitRequest(): void {
  fs.rmSync(quitRequest(), { force: true });
}

/**
 * Whether `cowait close` asked this panel to quit. The request is used up; one meant for an earlier panel
 * (its `cowait close` was stopped before tidying up) is thrown away, so it never closes the next one.
 */
export function takeQuitRequest(): boolean {
  const file = quitRequest();
  let raw: { pid?: unknown } | null = null;
  try {
    raw = parseJson(fs.readFileSync(file, 'utf8'));
  } catch (e: any) {
    if (e?.code === 'ENOENT' || isBusy(e)) return false;
  }
  try {
    fs.unlinkSync(file);
  } catch {
    /* gone already */
  }
  return raw?.pid === process.pid;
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
/** A lock without a PID in it yet is being written; one that stays so for longer never will be. */
const LOCK_FILL_MS = 1500;

/**
 * PID of another panel that holds the lock for this data folder, or null. Freshness comes first:
 * a killed panel's PID can soon belong to an unrelated program (Windows reuses PIDs quickly).
 */
export function lockHolder(file = paths.lock()): number | null {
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

/** Remove a file that may be gone already or, on Windows, held open for a moment. */
function drop(file: string): void {
  try {
    fs.unlinkSync(file);
  } catch {
    /* gone, or the next start's to clean up */
  }
}

/**
 * Make our lock, unless there is one: false. It is written under another name and then linked into
 * place, which the file system does in one step and only when the name is free: nobody ever sees
 * it half written.
 */
function createLock(file: string): boolean {
  const mode = privateMode(file, 'file');
  const payload = JSON.stringify({ pid: process.pid, t: Date.now() });
  const own = `${file}.${process.pid}.new`;
  try {
    fs.writeFileSync(own, payload, { mode });
    fs.linkSync(own, file);
    return true;
  } catch (e: any) {
    if (e?.code === 'EEXIST') return false;
  } finally {
    drop(own);
  }
  // No hard links here (exFAT, some network drives): create it, then fill it. Whoever looks in
  // between finds it empty and waits (LOCK_FILL_MS).
  try {
    fs.writeFileSync(file, payload, { flag: 'wx', mode });
    return true;
  } catch (e: any) {
    if (e?.code === 'EEXIST' || isBusy(e)) return false;
    throw e;
  }
}

/** Is another panel between creating its lock and writing its PID into it? */
function beingWritten(file: string): boolean {
  try {
    return Date.now() - fs.statSync(file).mtimeMs < LOCK_FILL_MS && !readJson<{ pid?: number }>(file, {}).pid;
  } catch {
    return false;
  }
}

/**
 * Take a lock nobody holds out of the way. Two panels can come across the same one, and by the time
 * the slower one removes it the name may already be the faster one's new lock. So only the panel
 * that holds the claim removes anything, after looking again: while the lock is there nobody can
 * make another, and without the claim nobody can take it away.
 */
export function clearLock(file: string): void {
  const claim = `${file}.takeover`;
  try {
    fs.writeFileSync(claim, '', { flag: 'wx' });
  } catch {
    // Another panel is at it: look again in a moment. One that died doing it left the claim behind.
    try {
      if (Date.now() - fs.statSync(claim).mtimeMs > LOCK_FILL_MS) drop(claim);
    } catch {
      /* done already */
    }
    return;
  }
  try {
    if (!lockHolder(file) && !beingWritten(file)) drop(file);
  } finally {
    drop(claim);
  }
}

/** Only one panel may consume events at a time, otherwise rewards would be counted twice. */
export function acquireLock(): { ok: true } | { ok: false; pid: number } {
  ensureDir(dataDir());
  const file = paths.lock();
  const end = Date.now() + 2 * LOCK_FILL_MS;
  do {
    if (createLock(file)) return { ok: true };
    const holder = lockHolder();
    if (holder) return { ok: false, pid: holder };
    if (beingWritten(file)) pause(25);
    else {
      clearLock(file);
      pause(5);
    }
  } while (Date.now() < end);
  return { ok: false, pid: lockHolder() ?? (readJson<{ pid?: number }>(file, {}).pid || 0) };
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
