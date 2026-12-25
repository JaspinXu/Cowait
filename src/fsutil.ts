import fs from 'node:fs';
import path from 'node:path';
import { dataDir, within } from './paths.js';

/**
 * The data folder holds Claude's diffs, the first line of your prompts, Bash commands and your
 * notes. On macOS and Linux what Cowait creates there is private to your account (0700 folders,
 * 0600 files) whatever the umask, so other accounts on a shared machine cannot read it. Windows
 * keeps the user profile private by its ACLs, and mode bits mean nothing there.
 */
export function privateMode(p: string, kind: 'dir' | 'file', platform: NodeJS.Platform = process.platform): number | undefined {
  if (platform === 'win32' || !within(p, dataDir())) return undefined;
  return kind === 'dir' ? 0o700 : 0o600;
}

/**
 * A data folder made by an older version (or by hand) may be open to other accounts: close it
 * (best effort). Its files then cannot be reached by anyone else, whatever their own modes.
 * Returns whether anything was changed.
 */
export function tightenDataDir(platform: NodeJS.Platform = process.platform): boolean {
  if (platform === 'win32') return false;
  try {
    const dir = dataDir();
    if ((fs.statSync(dir).mode & 0o077) === 0) return false;
    fs.chmodSync(dir, 0o700);
    return true;
  } catch {
    return false; // not there yet, or not ours to change
  }
}

export function ensureDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true, mode: privateMode(dir, 'dir') });
}

/** Parse JSON, tolerating the UTF-8 BOM that Windows tools (PowerShell 5, Notepad) like to add. */
export function parseJson<T = unknown>(text: string): T {
  return JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text) as T;
}

export function readJson<T>(file: string, fallback: T): T {
  try {
    return parseJson<T>(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

/**
 * A file you may edit by hand: what it holds, or `broken` when it is there and cannot be read as
 * JSON. That is not the same as having no file: a setting in it may be the one that was turned off.
 */
export function readEdited<T>(file: string): { value: T | null; broken: boolean } {
  let raw: string;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (e) {
    return { value: null, broken: (e as { code?: string }).code !== 'ENOENT' };
  }
  try {
    return { value: raw.trim() ? parseJson<T>(raw) : null, broken: false };
  } catch {
    return { value: null, broken: true };
  }
}

/** Block this thread for `ms` (short waits in synchronous file code; there is no event loop to yield to). */
export function pause(ms: number): void {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  } catch {
    // A runtime that does not allow blocking waits here: spin instead (these waits are short).
    const end = Date.now() + ms;
    while (Date.now() < end) {
      /* wait */
    }
  }
}

/** Errors Windows gives while another program has the file open: worth trying again in a moment. */
const BUSY = new Set(['EPERM', 'EBUSY', 'EACCES']);
export const isBusy = (e: unknown): boolean => BUSY.has((e as { code?: string } | null)?.code ?? '');
const RENAME_TRIES_MS = 1000;

/** What went wrong, in a word: ENOSPC, EPERM… */
export const errorCode = (e: unknown): string => (e as { code?: string } | null)?.code ?? String((e as Error)?.message ?? e).slice(0, 60);

export function renamePatiently(from: string, to: string): void {
  let waited = 0;
  let step = 10;
  for (;;) {
    try {
      fs.renameSync(from, to);
      return;
    } catch (e: any) {
      if (!BUSY.has(e?.code) || waited >= RENAME_TRIES_MS) throw e;
      pause(step);
      waited += step;
      step = Math.min(step * 2, 200);
    }
  }
}

/**
 * Write JSON via a temp file + rename, so readers see the old file or the new one, never part of one.
 * - The temp file is flushed to disk before the rename: after a power cut the file holds the old
 *   version or the new one, not the empty or zero-filled file a crash can otherwise leave.
 * - Windows refuses to replace a file another program has open (the status line reading it, an
 *   antivirus scan): the rename is retried for about a second. It never falls back to writing in
 *   place. If it still fails, the old file stays as it was, the temp file is removed, and the error
 *   is thrown for the caller to deal with.
 * - `backup`: copy the current file there first, so the last good version is always at hand.
 */
/** The permission bits of a file that exists (POSIX); undefined on Windows or when there is none. */
function existingMode(file: string): number | undefined {
  if (process.platform === 'win32') return undefined;
  try {
    return fs.statSync(file).mode & 0o777;
  } catch {
    return undefined;
  }
}

export function writeJsonAtomic(file: string, data: unknown, pretty = false, opts: { backup?: string } = {}): void {
  ensureDir(path.dirname(file));
  const body = pretty ? JSON.stringify(data, null, 2) + '\n' : JSON.stringify(data);
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  try {
    const fd = fs.openSync(tmp, 'w', privateMode(file, 'file'));
    try {
      // Replacing a file must not open it up: a 0600 ~/.claude/settings.json often holds API keys.
      const keep = existingMode(file);
      if (keep !== undefined) fs.fchmodSync(fd, keep);
      fs.writeFileSync(fd, body);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    if (opts.backup) {
      try {
        fs.copyFileSync(file, opts.backup);
      } catch {
        /* no file yet, or the backup is busy: the next save makes one */
      }
    }
    renamePatiently(tmp, file);
  } catch (e) {
    try {
      fs.unlinkSync(tmp);
    } catch {
      /* never created */
    }
    throw e;
  }
}

/** Most that one folder of copies holds. */
const MAX_COPIES = 100 * 1024 * 1024;

/** The folders of copies, and for how many days they keep one: what a file held before an edit (hook.ts), and before `x` (undo.ts). */
const KEEP_DAYS = { before: 2, undone: 7 };

/** Copies older than that go, and the oldest when there is no room for `more` bytes. */
function forgetCopies(folder: keyof typeof KEEP_DAYS, more: number, now: number): void {
  const dir = path.join(dataDir(), folder);
  let room = MAX_COPIES - more;
  // The names start with the time: the newest first.
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir).sort().reverse() : []) {
    try {
      const st = fs.statSync(path.join(dir, f));
      room -= st.size;
      if (room < 0 || now - st.mtimeMs > KEEP_DAYS[folder] * 24 * 60 * 60 * 1000) fs.unlinkSync(path.join(dir, f));
    } catch {
      /* gone already */
    }
  }
}

/** All that is past its time, in every folder: no new copy may ever come to push it out. */
export function forgetOldCopies(now = Date.now()): void {
  for (const folder of Object.keys(KEEP_DAYS) as (keyof typeof KEEP_DAYS)[]) forgetCopies(folder, 0, now);
}

/** Keep a copy for some days, private to you, as `<data>/<folder>/<time>-…-<name>`. Returns where it is. */
export function keepCopy(folder: keyof typeof KEEP_DAYS, name: string, bytes: string | Uint8Array, now = Date.now()): string {
  const dir = path.join(dataDir(), folder);
  ensureDir(dir);
  forgetCopies(folder, bytes.length, now);
  const copy = path.join(dir, `${now}-${Math.random().toString(36).slice(2, 6)}-${name.replace(/[^\p{L}\p{N}._-]/gu, '_').slice(-80)}`);
  fs.writeFileSync(copy, bytes, { mode: privateMode(copy, 'file'), flag: 'wx' });
  return copy;
}

/** The newest copy in a folder. */
export function lastCopy(folder: keyof typeof KEEP_DAYS): string | null {
  const dir = path.join(dataDir(), folder);
  try {
    const [name] = fs.readdirSync(dir).sort().reverse();
    return name ? path.join(dir, name) : null;
  } catch {
    return null; // there never was one
  }
}

export function appendLine(file: string, line: string): void {
  ensureDir(path.dirname(file));
  fs.appendFileSync(file, line + '\n', { mode: privateMode(file, 'file') });
}
