import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { structuredPatch } from 'diff';
import { afterAll } from 'vitest';
import { textDigest, toEvent, untab, type IEvent } from '../src/events.js';

/**
 * Scratch folders for tests live inside the clone (data/ is git-ignored), not in the system temp
 * folder, and are removed when the test file finishes: nothing piles up on the system drive.
 */
const root = path.resolve(__dirname, '..', 'data', '.test-tmp');
const made: string[] = [];

export function tempDir(prefix: string): string {
  fs.mkdirSync(root, { recursive: true });
  const dir = fs.mkdtempSync(path.join(root, prefix));
  made.push(dir);
  return dir;
}

afterAll(() => {
  for (const dir of made.splice(0)) {
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    } catch {
      // Windows: a program a test started may still have the folder open. A leftover in the
      // git-ignored data/.test-tmp is harmless; failing every test in the file over it is not.
    }
  }
});

/** Point Cowait at a fresh data folder for one test. */
export function tempHome(): string {
  const dir = tempDir('cowait-test-');
  process.env.COWAIT_HOME = dir;
  return dir;
}

/**
 * What Claude Code 2.1.358 hands the hook after changing a file (`before` null: a new one): tabs
 * shown as spaces in the patch, line breaks as LF, a byte order mark still there.
 */
export function claudeCode(cwd: string, name: string, before: string | null, after: string, sid = 's'): any {
  const lf = (s: string) => s.replace(/\r\n/g, '\n');
  const shown = (s: string) => lf(s).split('\n').map(untab).join('\n');
  const file = path.join(cwd, name);
  return {
    hook_event_name: 'PostToolUse',
    session_id: sid,
    cwd,
    tool_name: before ? 'Edit' : 'Write',
    tool_input: before ? { file_path: file, old_string: lf(before), new_string: lf(after) } : { file_path: file, content: lf(after) },
    tool_response: {
      filePath: file,
      type: before === null ? 'create' : 'update',
      originalFile: before === null ? null : lf(before),
      structuredPatch: before === null ? [] : structuredPatch(file, file, shown(before), shown(after), undefined, undefined, { context: 3 }).hunks,
    },
  };
}

/** What the hook logs of that, when nobody has written to the file since: it holds `after` to the letter. */
export function edited(cwd: string, name: string, before: string | null, after: string, t = Date.now()): IEvent {
  const e = toEvent(claudeCode(cwd, name, before, after), t) as Extract<IEvent, { k: 'tool' }>;
  if (e.edit!.left === textDigest(after)) e.edit!.whole = { now: createHash('sha1').update(after).digest('hex') };
  return JSON.parse(JSON.stringify(e)); // through the log
}

export function readEvents(home: string): any[] {
  try {
    return fs
      .readFileSync(path.join(home, 'events.jsonl'), 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l));
  } catch {
    return [];
  }
}
