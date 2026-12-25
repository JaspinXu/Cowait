import { describe, it, expect, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { handleHook, hookReply } from '../src/hook.js';
import { addNote, formatNotes, pendingNotes, undoText, withdrawNote, type Note } from '../src/feedback.js';
import { applyEvents } from '../src/engine/reducer.js';
import { newState, recordNote, waitingNotes } from '../src/engine/state.js';
import { noteTarget } from '../src/ui/App.js';
import { readEvents, tempHome } from './helpers.js';

let home: string;
beforeEach(() => {
  home = tempHome();
});

const tool = (cwd: string, t: number) => handleHook(JSON.stringify({ session_id: 'x', cwd, hook_event_name: 'PostToolUse', tool_name: 'Read' }), t);

describe('note routing', () => {
  it('hands a note only to a Claude session working in that project', () => {
    addNote({ id: 'a', t: 1, text: 'for project A', cwd: '/work/projA' });
    addNote({ id: 'b', t: 2, text: 'for whoever is next' });

    const elsewhere = tool('/work/projB', 10);
    expect(elsewhere).toContain('for whoever is next');
    expect(elsewhere).not.toContain('for project A');
    expect(pendingNotes().map((n) => n.id)).toEqual(['a']);

    // A session inside the project (Claude cd'd into a subfolder) still counts.
    expect(tool('/work/projA/src', 11)).toContain('for project A');
    expect(pendingNotes()).toEqual([]);
  });

  it('does not treat a folder that merely shares a name prefix as the same project', () => {
    addNote({ id: 'a', t: 1, text: 'for app', cwd: '/work/app' });
    expect(tool('/work/app-v2', 10)).toBeNull();
    expect(pendingNotes()).toHaveLength(1);
  });

  it('a session in a parent folder (or at the root) does not take a project’s note', () => {
    addNote({ id: 'p', t: 1, text: 'for shop-api', cwd: '/home/dev/shop-api' });
    expect(tool('/home/dev', 10)).toBeNull();
    expect(tool('/', 11)).toBeNull();
    expect(pendingNotes()).toHaveLength(1);
  });

  it('the session a note was written for gets it, whichever folder it is in now', () => {
    addNote({ id: 's', t: 1, text: 'for this session', cwd: '/home/dev/shop-api/src', sid: 'abc' });
    const out = handleHook(JSON.stringify({ session_id: 'abc', cwd: '/home/dev/shop-api', hook_event_name: 'PostToolUse', tool_name: 'Read' }), 10);
    expect(out).toContain('for this session');
  });

  it('compares Windows folders without caring about case or slash style', () => {
    addNote({ id: 'w', t: 1, text: 'from the panel', cwd: 'G:\\Cowait' });
    expect(handleHook(JSON.stringify({ session_id: 'x', cwd: 'g:/cowait/src', hook_event_name: 'UserPromptSubmit' }), 10)).toContain('from the panel');
  });
});

const at = (sid: string, cwd: string, hook_event_name: string, t: number, extra: object = {}) =>
  handleHook(JSON.stringify({ session_id: sid, cwd, hook_event_name, ...extra }), t);

describe('a note written for one Claude session', () => {
  it('is left for that session, not taken by another session in the same project', () => {
    addNote({ id: 'n', t: 1, text: 'this breaks the API', file: 'api.ts', cwd: '/work/shop', sid: 'A' });
    // A second tab in the same repo: its next tool call, and its Stop (which would be blocked).
    expect(at('B', '/work/shop', 'PostToolUse', 10, { tool_name: 'Read' })).toBeNull();
    expect(at('B', '/work/shop', 'Stop', 11, { stop_hook_active: false })).toBeNull();
    // A worktree session below the repo, and a headless `claude -p` script in the repo.
    expect(at('W', '/work/shop/.claude/worktrees/w1', 'PostToolUse', 12, { tool_name: 'Read' })).toBeNull();
    expect(at('P', '/work/shop', 'UserPromptSubmit', 13, { prompt: 'write a commit message' })).toBeNull();
    expect(pendingNotes().map((n) => n.id)).toEqual(['n']);
    // A itself gets it with its next prompt.
    expect(at('A', '/work/shop', 'UserPromptSubmit', 14, { prompt: 'go on' })).toContain('this breaks the API');
    expect(pendingNotes()).toEqual([]);
  });

  it('goes to the next session in its project once that session has ended (/exit, /clear)', () => {
    addNote({ id: 'n', t: 1, text: 'for the closed tab', cwd: '/work/shop', sid: 'A' });
    at('A', '/work/shop', 'SessionEnd', 5, { reason: 'clear' });
    // Still never to a session in another project or a parent folder.
    expect(at('X', '/work/other', 'PostToolUse', 9, { tool_name: 'Read' })).toBeNull();
    expect(at('C', '/work/shop', 'PostToolUse', 10, { tool_name: 'Read' })).toContain('for the closed tab');
  });

  it('a resumed session (same id) gets its notes to itself again', () => {
    at('A', '/work/shop', 'SessionEnd', 5, { reason: 'other' });
    at('A', '/work/shop', 'UserPromptSubmit', 6, { prompt: 'back again' });
    addNote({ id: 'n', t: 7, text: 'for the resumed tab', cwd: '/work/shop', sid: 'A' });
    expect(at('B', '/work/shop', 'PostToolUse', 10, { tool_name: 'Read' })).toBeNull();
    expect(at('A', '/work/shop', 'PostToolUse', 11, { tool_name: 'Read' })).toContain('for the resumed tab');
  });

  it('after half an hour unclaimed, any session in the project may take it', () => {
    addNote({ id: 'n', t: 1000, text: 'still waiting', cwd: '/work/shop', sid: 'A' });
    expect(at('B', '/work/shop', 'PostToolUse', 1000 + 29 * 60_000, { tool_name: 'Read' })).toBeNull();
    expect(at('B', '/work/shop', 'PostToolUse', 1000 + 31 * 60_000, { tool_name: 'Read' })).toContain('still waiting');
  });

  it('forgets ended sessions after a week', () => {
    at('old', '/work/shop', 'SessionEnd', 5);
    const marker = path.join(home, 'ended', 'old');
    expect(fs.existsSync(marker)).toBe(true);
    const weekAgo = (Date.now() - 8 * 24 * 3600_000) / 1000;
    fs.utimesSync(marker, weekAgo, weekAgo);
    at('new', '/work/shop', 'SessionEnd', Date.now());
    expect(fs.readdirSync(path.join(home, 'ended'))).toEqual(['new']);
  });
});

describe('claiming a note', () => {
  it('parallel hook processes deliver each note exactly once', async () => {
    // Claude runs parallel tool calls all the time, and each PostToolUse is its own hook process.
    // On Windows two renames of one file could both succeed, so a note went out two or more times.
    const hookJs = path.resolve(__dirname, '../dist/hook.js');
    const payload = JSON.stringify({ session_id: 'x', cwd: '/proj', hook_event_name: 'PostToolUse', tool_name: 'Read' });
    for (let round = 0; round < 3; round++) {
      const ids = ['a', 'b', 'c', 'd', 'e'].map((x) => x + round);
      ids.forEach((id, i) => addNote({ id, t: i + 1, text: `note ${id}` }));
      const procs = Array.from({ length: 40 }, () =>
        spawn(process.execPath, [hookJs, '--cowait-hook'], { env: { ...process.env, COWAIT_HOME: home }, stdio: ['pipe', 'pipe', 'ignore'] }),
      );
      const outs = procs.map(
        (p) =>
          new Promise<string>((resolve) => {
            let out = '';
            p.stdout!.on('data', (c) => (out += c));
            p.on('close', () => resolve(out));
          }),
      );
      // Let them all start, then hand every one its payload at the same moment.
      await new Promise((r) => setTimeout(r, 700));
      for (const p of procs) p.stdin!.end(payload);
      const all = (await Promise.all(outs)).join('\n');
      for (const id of ids) expect(all.split(`"note ${id}\\"`).length - 1, `note ${id} delivered`).toBe(1);
      expect(fs.readdirSync(path.join(home, 'feedback'))).toEqual([]);
    }
  }, 30_000);

  it('a note whose first read failed still goes only to its own project', () => {
    addNote({ id: 'n', t: 1, text: 'for the shop', cwd: '/work/shop' });
    const read = fs.readFileSync;
    let busy = true;
    const spy = vi.spyOn(fs, 'readFileSync').mockImplementation(((f: any, ...rest: any[]) => {
      if (busy && String(f).endsWith('-n.json')) {
        busy = false; // a virus scanner has it open, this once
        throw Object.assign(new Error('busy'), { code: 'EBUSY' });
      }
      return (read as any)(f, ...rest);
    }) as typeof fs.readFileSync);
    try {
      expect(at('X', '/work/other', 'PostToolUse', 9, { tool_name: 'Read' })).toBeNull();
      expect(busy).toBe(false);
    } finally {
      spy.mockRestore();
    }
    expect(at('C', '/work/shop', 'PostToolUse', 10, { tool_name: 'Read' })).toContain('for the shop');
  });

  it('a claim left by a hook that died is taken over after a minute', () => {
    addNote({ id: 'n', t: 1, text: 'left behind' });
    const note = path.join(home, 'feedback', '1-n.json');
    fs.writeFileSync(note + '.claim', 'crashed-hook');
    expect(tool('/proj', 10)).toBeNull(); // someone is delivering it right now
    const old = (Date.now() - 61_000) / 1000;
    fs.utimesSync(note + '.claim', old, old);
    expect(tool('/proj', 11)).toContain('left behind');
    expect(fs.readdirSync(path.join(home, 'feedback'))).toEqual([]);
  });
});

describe('handing notes over', () => {
  it('keeps a note until the reply that carries it has been written', () => {
    addNote({ id: 'n', t: 1, text: 'add a test' });
    const reply = hookReply(JSON.stringify({ session_id: 's', cwd: '/proj', hook_event_name: 'Stop', stop_hook_active: false }), 10);
    expect(JSON.parse(reply.out!).reason).toContain('"add a test"');
    // Claimed: a parallel hook does not take it as well…
    expect(tool('/proj', 11)).toBeNull();
    // …and when the reply could not be written, the next hook gets it.
    reply.failed();
    expect(readEvents(home).some((e) => e.k === 'delivered')).toBe(false);
    const again = hookReply(JSON.stringify({ session_id: 's', cwd: '/proj', hook_event_name: 'UserPromptSubmit' }), 12);
    expect(JSON.parse(again.out!).hookSpecificOutput.additionalContext).toContain('"add a test"');
    again.delivered();
    expect(pendingNotes()).toEqual([]);
    expect(readEvents(home).filter((e) => e.k === 'delivered')).toEqual([{ t: 12, k: 'delivered', sid: 's', ids: ['n'] }]);
  });

  it('still hands notes to Claude when the event log cannot be written (disk full, read-only)', () => {
    fs.mkdirSync(path.join(home, 'events.jsonl'));
    const cases = [
      { hook_event_name: 'Stop', stop_hook_active: false },
      { hook_event_name: 'PostToolUse', tool_name: 'Read', tool_input: {}, tool_response: {} },
      { hook_event_name: 'UserPromptSubmit', prompt: 'go on' },
    ];
    cases.forEach((ev, i) => {
      addNote({ id: `d${i}`, t: 5, text: `note ${i}` });
      const out = handleHook(JSON.stringify({ session_id: 's', cwd: '/proj', ...ev }), 10 + i);
      const told = JSON.parse(out!);
      expect(String(told.reason ?? told.hookSpecificOutput?.additionalContext)).toContain(`"note ${i}"`);
    });
    expect(pendingNotes()).toEqual([]);
  });
});

describe('note tracking in the panel', () => {
  it('knows which notes still wait, and signals when Claude receives them', () => {
    const s = newState();
    recordNote(s, { id: 'n1', t: 1, text: 'keep the 200' });
    recordNote(s, { id: 'n2', t: 2, text: 'use pnpm' });
    expect(waitingNotes(s).map((n) => n.id)).toEqual(['n1', 'n2']);

    const sig = applyEvents(s, [{ t: 5, k: 'delivered', sid: 's', ids: ['n2'] }]);
    expect(sig).toContainEqual({ type: 'delivered', t: 5, count: 1 });
    expect(waitingNotes(s).map((n) => n.id)).toEqual(['n1']);
  });

  it('sends a note to the live session, and to the last project once Claude has quit', () => {
    const s = newState();
    applyEvents(s, [
      { t: 1, k: 'prompt', sid: 'a', cwd: '/work/shop', p: 'add a discount' },
      { t: 2, k: 'tool', sid: 'a', cwd: '/work/shop', tool: 'Edit', edit: { file: '/work/shop/cart.js', kind: 'edit', hunks: [{ old: 'a', new: 'b' }] } },
    ]);
    expect(noteTarget(s, '/elsewhere')).toMatchObject({ sid: 'a', cwd: '/work/shop' });
    // `claude -p` ends its session at once, and so does quitting Claude Code: the note is still for that project.
    applyEvents(s, [
      { t: 3, k: 'stop', sid: 'a', cwd: '/work/shop' },
      { t: 4, k: 'end', sid: 'a' },
    ]);
    const after = noteTarget(s, '/elsewhere');
    expect(after.cwd).toBe('/work/shop');
    expect(after.sid).toBeUndefined();
  });

  it('sends a note to the folder the panel runs in before Claude has done anything', () => {
    expect(noteTarget(newState(), '/work/fresh').cwd).toBe('/work/fresh');
  });

  it('keeps only the most recent notes', () => {
    const s = newState();
    for (let i = 0; i < 45; i++) recordNote(s, { id: `n${i}`, t: i, text: 'x' });
    expect(s.notes).toHaveLength(30);
    expect(s.notes[0].id).toBe('n15');
  });
});

describe('about a change you took back', () => {
  it('a note can be withdrawn until Claude has it', () => {
    addNote({ id: 'a', t: 1, text: 'undone', cwd: '/work/app' });
    expect(withdrawNote('a')).toBe(true);
    expect(tool('/work/app', 10)).toBeNull();

    addNote({ id: 'b', t: 2, text: 'undone too', cwd: '/work/app' });
    expect(tool('/work/app', 11)).toContain('undone too');
    expect(withdrawNote('b')).toBe(false);
  });

  const line = (n: Partial<Note>) => formatNotes([{ id: 'x', t: 1, text: '', file: 'src/a.ts', ...n }]).split('\n').at(-1);

  it.each([
    [{ did: 'done' }, 'the user undid your changes to this file. Nothing else in the file was touched. It is not as you last read it, and they do not want those changes made again unless they ask for it.'],
    [{ did: 'done', commit: true }, 'the user undid your changes to this file. It is now as in the last commit. It is not as you last read it, and they do not want those changes made again unless they ask for it.'],
    [{ did: 'done', still: true }, 'the user undid your changes to this file. Only in the file on disk: the last commit still has them. It is not as you last read it, and they do not want those changes made again unless they ask for it.'],
    [{ did: 'done', one: 'line 3, `x`' }, 'the user undid one of your changes to this file (line 3, `x`). Nothing else in the file was touched. It is not as you last read it, and they do not want that change made again unless they ask for it.'],
    [{ did: 'done', created: true }, 'the user removed this file, which you had created. They do not want it created again unless they ask for it.'],
    [{ did: 'done', one: 'line 3, `x`', shell: true, commit: true }, 'the user put one part of this file back to how the last commit has it (line 3, `x`). Nothing else in the file was touched. It is not as you last read it, and they do not want that part changed again unless they ask for it.'],
    [{ did: 'ask' }, 'the user undid your changes to this file. The panel could not take them out itself, so they are still in the file on disk. The user wants them gone, and everything that is not yours left as it is. This is about the file on disk: every commit stays as it is.'],
    [{ did: 'ask', created: true }, 'the user does not want this file, which you created. It has changed since, so the panel did not remove it, and it is still on disk. The user wants it gone, unless something in it is not yours: then only what you wrote. This is about the file on disk: every commit stays as it is.'],
    [{ did: 'ask', untold: true }, 'the user undid what you did to this file, what your commands did to it included. The panel could not take it out itself: it cannot tell what the file held before, or whether it was there. The user wants what you wrote or changed gone, and what the file held before left as it is. The file itself goes only if you created it. This is about the file on disk: every commit stays as it is.'],
    [{ did: 'ask', one: 'line 3, `x`' }, 'the user undid one of your changes to this file (line 3, `x` when you made it). The panel could not take it out itself, so it is still in the file on disk. The user wants it gone, and the rest of the file left as it is. This is about the file on disk: every commit stays as it is.'],
    [{ did: 'back' }, 'the user put your changes to this file back after all: they are in the file again.'],
    [{ did: 'back', one: 'line 3, `x`' }, 'the user put one of your changes to this file (line 3, `x`) back after all: it is in the file again.'],
    [{ did: 'back', one: 'line 3, `x`', shell: true }, 'the user put that part of this file (line 3, `x`) back after all: it is as you had left it again.'],
    [{ did: 'back', created: true }, 'the user put this new file back after all: it is there again.'],
  ] as const)('Claude reads what became of the file: %o', (what, said) => {
    expect(line({ text: undoText(what), panel: true })).toBe(`- src/a.ts: ${said}`);
  });

  // Text that gives orders from next to a tool's result reads like an attempt to steer Claude: it declined about one in four.
  it('it says what you did, and orders nothing', () => {
    const all = (['done', 'ask', 'back'] as const).flatMap((did) => [{}, { one: 'line 3' }, { created: true }, { untold: true }].map((x) => undoText({ did, ...x }, 'why')));
    for (const when of ['working', 'prompt'] as const) {
      const text = formatNotes(all.map((said, i) => ({ id: `${i}`, t: i, text: said, panel: true })), when);
      expect(text).toMatch(/^\[Cowait\] The user reviews your changes in a side panel/);
      expect(text).not.toMatch(/\b(please|you must|(?<!they )do not|don't|take them into account|follow)\b/i);
    }
  });

  it('then your reason, in your words', () => {
    expect(line({ text: undoText({ did: 'back' }, ' it was\n fine '), panel: true })).toMatch(/ Their reason: "it was fine"$/);
  });

  it('a note of your own says which lines were on screen', () => {
    expect(line({ text: 'why this?', at: 'lines 20-41' })).toBe('- src/a.ts (lines 20-41): the user wrote: "why this?"');
  });
});
