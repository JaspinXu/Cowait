import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { readNewEvents, rotateIfLarge } from '../src/engine/store.js';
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
/** Poll like the panel does until nothing new comes; every event seen, the final offset, and each step's size. */
const drain = (offset: number, max?: number) => {
  const seen: number[] = [];
  const steps: number[] = [];
  for (let i = 0; i < 1000; i++) {
    const r = readNewEvents(offset, max);
    seen.push(...ts(r.events));
    if (r.offset === offset && !r.events.length) break;
    steps.push(r.offset - offset);
    offset = r.offset;
  }
  return { seen, offset, steps };
};

describe('event log', () => {
  it('reads a backlog left while the panel was closed a chunk at a time, losing nothing', () => {
    // A huge backlog used to be read as one string: past ~512 MB that throws, on every start.
    fs.writeFileSync(file, lines(0, 1000));
    const { seen, offset, steps } = drain(0, 4096);
    expect(steps.length).toBeGreaterThan(1);
    expect(Math.max(...steps)).toBeLessThanOrEqual(4096);
    expect(seen).toEqual(Array.from({ length: 1000 }, (_, i) => i));
    expect(offset).toBe(fs.statSync(file).size);
  });

  it('steps over a line too long to be an event instead of getting stuck on it', () => {
    fs.writeFileSync(file, line(1) + 'x'.repeat(10_000) + '\n' + line(2));
    expect(drain(0, 4096).seen).toEqual([1, 2]);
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
    const { offset } = drain(0);
    fs.appendFileSync(file, lines(5, 3)); // written after the panel's last poll…
    fs.renameSync(file, prev); // …then the hook moved the file away
    expect(drain(offset).seen).toEqual([5, 6, 7]);
    fs.writeFileSync(file, lines(8, 2));
    const r = readNewEvents(0);
    expect(ts(r.events)).toEqual([8, 9]);
  });

  it('picks up a file started afresh even when it has already grown past the old position', () => {
    fs.writeFileSync(file, lines(0, 5));
    const { offset } = drain(0);
    fs.renameSync(file, prev);
    // A new file, longer than the old position by now: reading from there would start mid-line.
    fs.writeFileSync(file, JSON.stringify({ t: 100, k: 'tool', sid: 'longer-session-id', cwd: '/p', tool: 'Read' }) + '\n' + lines(101, 5));
    expect(fs.statSync(file).size).toBeGreaterThan(offset);
    expect(drain(offset).seen).toEqual([100, 101, 102, 103, 104, 105]);
  });

  it('does not read a huge old file at once: starts the new one from the top instead', () => {
    fs.writeFileSync(prev, lines(0, 10) + 'x'.repeat(LOG_CAP + 10) + '\n' + lines(10, 2));
    fs.writeFileSync(file, lines(50, 2));
    // The saved position was near the start of that huge old file.
    expect(drain(line(0).length, 1024).seen).toEqual([50, 51]);
  });

  it('the panel’s own rotation reads only what is new and clears the hook’s old file', () => {
    fs.writeFileSync(file, lines(0, 3) + 'x'.repeat(2 * 1024 * 1024) + '\n' + lines(3, 2));
    fs.writeFileSync(prev, lines(-5, 5));
    const { offset } = drain(0);
    expect(rotateIfLarge(offset)).toEqual({ events: [], rotated: true });
    expect(fs.existsSync(file)).toBe(false);
    expect(fs.existsSync(prev)).toBe(false);
    expect(fs.readdirSync(home).filter((f) => f.startsWith('events'))).toEqual([]);
  });
});
