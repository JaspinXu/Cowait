/** Disk I/O for the panel: state file, incremental event reading, log rotation, single-instance lock. */
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../paths.js';
import { ensureDir, parseJson, pause, readJson, writeJsonAtomic } from '../fsutil.js';
import type { IEvent } from '../events.js';
import { normalizeState, type State } from './state.js';
import { applyEvents, sweep } from './reducer.js';
import { dataDir } from '../paths.js';

/** The last good state, refreshed on every save: what a damaged state.json is restored from. */
const backupOf = (file: string) => file + '.bak';

/** Read a state file: its contents, 'missing', or 'bad' (truncated, empty, zero-filled, unreadable). */
function readStateFile(file: string): Partial<State> | 'missing' | 'bad' {
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e: any) {
    return e?.code === 'ENOENT' ? 'missing' : 'bad';
  }
  try {
    const raw = parseJson<unknown>(text);
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Partial<State>) : 'bad';
  } catch {
    return 'bad';
  }
}

/** A failed read gets one more try a moment later (another program may have had the file open). */
function readPatiently(file: string): Partial<State> | 'missing' | 'bad' {
  const first = readStateFile(file);
  if (first !== 'bad') return first;
  pause(50);
  return readStateFile(file);
}

/**
 * For commands and the status line: read-only. A damaged file falls back to the backup in memory;
 * nothing on disk changes (the panel may be saving at this very moment).
 */
export function loadState(): State {
  const raw = readPatiently(paths.state());
  if (raw === 'missing') return normalizeState(null);
  if (raw !== 'bad') return normalizeState(raw);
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
  const { events, offset } = readNewEvents(s.offset);
  applyEvents(s, events);
  s.offset = offset;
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
    if (e?.code === 'ENOENT') return null;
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
  const raw = readPatiently(file);
  if (raw === 'missing') return { state: normalizeState(null) };
  if (raw !== 'bad') return { state: normalizeState(raw) };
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

/** Read complete lines appended to the event log since `offset`. */
export function readNewEvents(offset: number): { events: IEvent[]; offset: number } {
  const file = paths.events();
  let size: number;
  try {
    size = fs.statSync(file).size;
  } catch {
    return { events: [], offset: 0 };
  }
  if (size < offset) offset = 0; // log was rotated or truncated
  if (size === offset) return { events: [], offset };
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(size - offset);
    fs.readSync(fd, buf, 0, buf.length, offset);
    const lastNl = buf.lastIndexOf(0x0a);
    if (lastNl < 0) return { events: [], offset }; // a line is still being written
    const text = buf.subarray(0, lastNl).toString('utf8');
    const events: IEvent[] = [];
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      try {
        events.push(JSON.parse(line));
      } catch {
        /* skip corrupt line */
      }
    }
    return { events, offset: offset + lastNl + 1 };
  } finally {
    fs.closeSync(fd);
  }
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
  const events: IEvent[] = [];
  try {
    const rest = fs.readFileSync(old).subarray(offset).toString('utf8');
    for (const line of rest.split('\n')) {
      if (!line.trim()) continue;
      try {
        events.push(JSON.parse(line));
      } catch {
        /* partial line */
      }
    }
    fs.unlinkSync(old);
  } catch {
    /* ignore */
  }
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

/** Only one panel may consume events at a time, otherwise rewards would be counted twice. */
export function acquireLock(): { ok: true } | { ok: false; pid: number } {
  ensureDir(dataDir());
  const file = paths.lock();
  const cur = readJson<{ pid?: number }>(file, {});
  if (cur.pid && cur.pid !== process.pid && pidAlive(cur.pid)) return { ok: false, pid: cur.pid };
  writeJsonAtomic(file, { pid: process.pid, t: Date.now() });
  return { ok: true };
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
