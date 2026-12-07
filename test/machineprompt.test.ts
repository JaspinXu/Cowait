import { describe, it, expect } from 'vitest';
import { applyEvents } from '../src/engine/reducer.js';
import { newState, pendingCards } from '../src/engine/state.js';
import { toEvent, type IEvent } from '../src/events.js';

// Claude Code also fires UserPromptSubmit for messages it delivers itself: a subagent's report
// (`<agent-message from="…">`), a finished background task, a message from another session.
// Seen with a real Claude Code 2.1.337 run on 2026-12-07: an Explore subagent's report arrived
// mid-turn as a prompt titled `<agent-message from="a2d2…">`, which split one turn into two.

const payload = (prompt: string) => ({ hook_event_name: 'UserPromptSubmit', session_id: 's', cwd: '/p', prompt });
const edit = (t: number, file: string): IEvent => ({ t, k: 'tool', sid: 's', cwd: '/p', tool: 'Edit', edit: { file, kind: 'edit', hunks: [{ old: 'a', new: 'b' }] } });

describe('messages Claude Code delivers itself', () => {
  it('are logged as machine prompts, with none of their text', () => {
    for (const p of ['<agent-message from="a2d28775e8594d826">\nThe first line is hello.', '<task-notification>\n<task-id>b1</task-id>', '  <cross-session-message from="x">hi</cross-session-message>']) {
      const ev = toEvent(payload(p), 1) as any;
      expect(ev).toMatchObject({ k: 'prompt', sys: true });
      expect(ev.p).toBeUndefined();
    }
  });

  it('a prompt the user typed that starts with a tag is still the user’s', () => {
    const ev = toEvent(payload('<div> is not centred, fix it'), 1) as any;
    expect(ev.sys).toBeUndefined();
    expect(ev.p).toBe('<div> is not centred, fix it');
  });

  it('mid-turn, they continue the turn instead of starting a new one', () => {
    const s = newState();
    const sig = applyEvents(s, [
      { t: 0, k: 'prompt', sid: 's', cwd: '/p', p: 'Refactor the parser' },
      edit(1000, '/p/a.ts'),
      { t: 2000, k: 'prompt', sid: 's', cwd: '/p', sys: true },
      edit(3000, '/p/b.ts'),
      { t: 4000, k: 'stop', sid: 's', cwd: '/p' },
    ]);
    expect(s.turns).toHaveLength(1);
    expect(s.turns[0]).toMatchObject({ title: 'Refactor the parser', files: 2, start: 0 });
    expect(new Set(pendingCards(s).map((c) => c.turn)).size).toBe(1);
    expect(sig.filter((x) => x.type === 'turn_start')).toHaveLength(1);
    expect(sig.find((x) => x.type === 'turn_done')).toMatchObject({ ms: 4000, edits: 2 });
  });

  it('after the turn ended, they start a new untitled turn', () => {
    const s = newState();
    const sig = applyEvents(s, [
      { t: 0, k: 'prompt', sid: 's', cwd: '/p', p: 'Start the build agent' },
      { t: 1000, k: 'stop', sid: 's', cwd: '/p' },
      { t: 5000, k: 'prompt', sid: 's', cwd: '/p', sys: true },
      edit(6000, '/p/c.ts'),
      { t: 7000, k: 'stop', sid: 's', cwd: '/p' },
    ]);
    expect(s.turns).toHaveLength(2);
    expect(s.turns[1].title).toBeUndefined();
    expect(sig.filter((x) => x.type === 'turn_start')).toHaveLength(2);
  });
});
