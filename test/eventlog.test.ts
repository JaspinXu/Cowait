import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { readNewEvents, rotateIfLarge, type LogAt } from '../src/engine/store.js';
import { newState, normalizeState } from '../src/engine/state.js';
import { handleHook, LOG_CAP } from '../src/hook.js';
import { tempHome, readEvents } from './helpers.js';

let home: string;
let file: string;
let prev: string;
beforeEach(() => {
  home = tempHome();
  file = path.join(home, 'events.jsonl');
  prev = path.join(home, 'events.1.jsonl');
});

const line = (t: number) => JSON.stringify({ t, k: 'tool', sid: 's', cwd: '/p', tool: 'Read' }) + '\n';
const lines = (from: number, n: number) => Array.from({ length: n }, (_, i) => line(from + i)).join('');
const ts = (evs: { t: number }[]) => evs.map((e) => e.t);
const start: LogAt = { offset: 0, logHead: '' };
/** Poll like the panel does until nothing new comes; every event seen, the final position, and each step's size. */
const drain = (at: LogAt, max?: number) => {
  const seen: number[] = [];
  const steps: number[] = [];
  for (let i = 0; i < 10_000; i++) {
    const { events, ...next } = readNewEvents(at, max);
    seen.push(...ts(events));
    if (next.offset === at.offset && next.logHead === at.logHead && !events.length) break;
    steps.push(next.offset - at.offset);
    at = next;
  }
  return { seen, at, steps };
};

describe('event log', () => {
  it('reads a backlog left while the panel was closed a chunk at a time, losing nothing', () => {
    // A huge backlog used to be read as one string: past ~512 MB that throws, on every start.
    fs.writeFileSync(file, lines(0, 1000));
    const { seen, at, steps } = drain(start, 4096);
    expect(steps.length).toBeGreaterThan(1);
    expect(Math.max(...steps)).toBeLessThanOrEqual(4096);
    expect(seen).toEqual(Array.from({ length: 1000 }, (_, i) => i));
    expect(at.offset).toBe(fs.statSync(file).size);
  });

  it('steps over a line too long to be an event instead of getting stuck on it', () => {
    fs.writeFileSync(file, line(1) + 'x'.repeat(10_000) + '\n' + line(2));
    expect(drain(start, 4096).seen).toEqual([1, 2]);
  });

  it('the hook keeps the log bounded while the panel is closed: past the cap it starts a new file', () => {
    fs.writeFileSync(file, lines(0, 10) + 'x'.repeat(LOG_CAP) + '\n');
    handleHook(JSON.stringify({ session_id: 's', cwd: '/p', hook_event_name: 'PostToolUse', tool_name: 'Read' }), 99);
    // The full file is kept as events.1.jsonl (replacing an older one); the next event opens a new file.
    expect(fs.existsSync(file)).toBe(false);
    expect(fs.readFileSync(prev, 'utf8').endsWith(line(99))).toBe(true);
    handleHook(JSON.stringify({ session_id: 's', cwd: '/p', hook_event_name: 'PostToolUse', tool_name: 'Read' }), 100);
    expect(readEvents(home)).toEqual([{ t: 100, k: 'tool', sid: 's', cwd: '/p', tool: 'Read' }]);
  });

  it('after the hook started a new file, the panel reads what it had not seen of the old one, then the new one', () => {
    fs.writeFileSync(file, lines(0, 5));
    const { at } = drain(start);
    fs.appendFileSync(file, lines(5, 3)); // written after the panel's last poll…
    fs.renameSync(file, prev); // …then the hook moved the file away
    const rest = drain(at);
    expect(rest.seen).toEqual([5, 6, 7]);
    fs.writeFileSync(file, lines(8, 2));
    const now = drain(rest.at);
    expect(now.seen).toEqual([8, 9]);
    expect(drain(now.at).seen).toEqual([]); // and neither of them again
  });

  it('a log begun and filled while the panel was closed is read too, before the one after it', () => {
    // The panel had folded everything in and dropped the log (offset 0) before it closed.
    fs.writeFileSync(prev, lines(0, 500));
    fs.writeFileSync(file, lines(500, 5));
    const { seen, at } = drain(start, 4096);
    expect(seen).toEqual(Array.from({ length: 505 }, (_, i) => i));
    expect(drain(at).seen).toEqual([]);
    // The same when the log it was in the middle of has been replaced twice since.
    const lost = { offset: 40, logHead: 'some older log' };
    expect(drain(lost, 4096).seen).toEqual(Array.from({ length: 505 }, (_, i) => i));
  });

  it('a position saved by an older version is found again, and nothing is counted twice', () => {
    fs.writeFileSync(prev, lines(0, 5));
    fs.writeFileSync(file, lines(5, 5));
    const old = (offset: number) => normalizeState({ ...newState(), offset, logHead: undefined });
    expect(old(0).logHead).toBeNull();
    // It read the older file's tail and came back to 0: that file is done.
    expect(drain(old(0)).seen).toEqual([5, 6, 7, 8, 9]);
    expect(drain(old(lines(5, 2).length)).seen).toEqual([7, 8, 9]);
    fs.rmSync(file);
    expect(drain(old(lines(0, 3).length)).seen).toEqual([3, 4]);
  });

  it('picks up a file started afresh even when it has already grown past the old position', () => {
    fs.writeFileSync(file, lines(0, 5));
    const { at } = drain(start);
    fs.renameSync(file, prev);
    // A new file, longer than the old position by now: reading from there would start mid-line.
    fs.writeFileSync(file, JSON.stringify({ t: 100, k: 'tool', sid: 'longer-session-id', cwd: '/p', tool: 'Read' }) + '\n' + lines(101, 5));
    expect(fs.statSync(file).size).toBeGreaterThan(at.offset);
    expect(drain(at).seen).toEqual([100, 101, 102, 103, 104, 105]);
  });

  it('reads a full old file in chunks too, never at once', () => {
    fs.writeFileSync(file, lines(0, 1));
    const { at } = drain(start);
    fs.writeFileSync(prev, lines(0, 10) + 'x'.repeat(LOG_CAP + 10) + '\n' + lines(10, 2));
    fs.writeFileSync(file, lines(50, 2));
    const { seen, steps } = drain(at, 64 * 1024);
    expect(seen).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 50, 51]);
    expect(steps.length).toBeGreaterThan(1);
  });

  it('the panel’s own rotation reads only what is new and clears the hook’s old file', () => {
    fs.writeFileSync(file, lines(0, 3) + 'x'.repeat(2 * 1024 * 1024) + '\n' + lines(3, 2));
    fs.writeFileSync(prev, lines(-5, 5));
    const { at, seen } = drain(start);
    expect(seen).toHaveLength(10);
    // Still in the older file: the one that is there now has not been read.
    expect(rotateIfLarge({ ...at, logHead: 'some older log' }).rotated).toBe(false);
    expect(rotateIfLarge(at)).toEqual({ events: [], rotated: true });
    expect(fs.existsSync(file)).toBe(false);
    expect(fs.existsSync(prev)).toBe(false);
    expect(fs.readdirSync(home).filter((f) => f.startsWith('events'))).toEqual([]);
  });
});
