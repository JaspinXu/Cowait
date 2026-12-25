import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { agentFromArgs, parsePatch, readUnified, type AgentId } from '../src/agents.js';
import { handleHook } from '../src/hook.js';
import { addNote } from '../src/feedback.js';
import { applyEvents } from '../src/engine/reducer.js';
import { newState } from '../src/engine/state.js';
import type { IEvent } from '../src/events.js';
import { readEvents, tempHome } from './helpers.js';

/**
 * Payloads of the other coding agents. Codex: recorded from codex-cli 0.179.0 on Windows. The rest:
 * the examples of their hook documentation (antigravity.google/docs/hooks, Gemini CLI and Qwen Code).
 */
let home: string;
beforeEach(() => {
  home = tempHome();
});

const send = (agent: AgentId, payload: unknown, at = 1000) => handleHook(JSON.stringify(payload), at, agent);
let notes = 0;
const note = (cwd: string, sid: string, text = 'use a Map') => addNote({ id: `n${++notes}`, t: Date.now(), file: 'a.ts', text, cwd, sid });

describe('whose payload it is', () => {
  it('reads --agent=, and takes anything else for Claude Code', () => {
    expect(agentFromArgs(['node', 'hook.js', '--cowait-hook', '--agent=codex'])).toBe('codex');
    expect(agentFromArgs(['node', 'hook.js', '--cowait-hook'])).toBe('claude');
    expect(agentFromArgs(['--agent=somebody'])).toBe('claude');
  });
});

describe("Codex's patches", () => {
  it('splits one patch into the files it changed', () => {
    const edits = parsePatch(
      ['*** Begin Patch', '*** Update File: src/a.ts', '@@ function main()', ' keep', '-old', '+new', '@@', '-x', '+y', '*** Add File: src/new.ts', '+one', '+two', '*** Delete File: src/gone.ts', '*** End Patch'].join('\n'),
      '/proj',
    );
    expect(edits).toEqual([
      {
        tool_name: 'MultiEdit',
        tool_input: {
          file_path: path.join('/proj', 'src/a.ts'),
          edits: [
            { old_string: 'keep\nold', new_string: 'keep\nnew', under: true }, // the heading is not passed on, only that there was one
            { old_string: 'x', new_string: 'y' },
          ],
          whole_lines: true,
        },
      },
      { tool_name: 'Write', tool_input: { file_path: path.join('/proj', 'src/new.ts'), content: 'one\ntwo\n' }, tool_response: { type: 'create', unsure: true } },
    ]);
  });

  it('keeps absolute paths, follows a move, reads CRLF and a first section without @@', () => {
    const edits = parsePatch('*** Begin Patch\r\n*** Update File: C:\\p\\a.ts\r\n*** Move to: C:\\p\\b.ts\r\n-hello\r\n+world\r\n*** End of File\r\n*** End Patch\r\n', 'C:\\p');
    expect(edits).toEqual([{ tool_name: 'Edit', tool_input: { file_path: 'C:\\p\\b.ts', old_string: 'hello', new_string: 'world', whole_lines: true } }]);
  });

  it('makes nothing of text that is no patch', () => {
    expect(parsePatch('')).toEqual([]);
    expect(parsePatch('*** Begin Patch\n*** End Patch')).toEqual([]);
    expect(parsePatch('rm -rf node_modules')).toEqual([]);
  });
});

describe('Codex', () => {
  const base = { session_id: '019b4c-codex', turn_id: 't1', cwd: 'G:\\proj', permission_mode: 'default' };

  it('logs a turn: prompt, patch, command, stop', () => {
    send('codex', { ...base, hook_event_name: 'UserPromptSubmit', prompt: 'fix hello' }, 1000);
    send(
      'codex',
      {
        ...base,
        hook_event_name: 'PostToolUse',
        tool_name: 'apply_patch',
        tool_input: { command: '*** Begin Patch\n*** Update File: G:\\proj\\hello.txt\n@@\n-hello\n+world\n*** End Patch' },
        tool_response: 'Exit code: 0\nWall time: 0.7 seconds\nOutput:\nSuccess. Updated the following files:\nM hello.txt',
      },
      2000,
    );
    send('codex', { ...base, hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'npm test' }, tool_response: 'Tests  12 passed (12)\r\n' }, 3000);
    send('codex', { ...base, hook_event_name: 'Stop', stop_hook_active: false }, 4000);
    const events = readEvents(home);
    expect(events.map((e) => [e.k, e.a])).toEqual([
      ['prompt', 'codex'],
      ['tool', 'codex'],
      ['tool', 'codex'],
      ['stop', 'codex'],
    ]);
    expect(events[1].edit).toMatchObject({ file: 'G:\\proj\\hello.txt', hunks: [{ old: 'hello', new: 'world' }] });
    expect(events[2].bash.result).toBe('pass');

    const s = newState();
    const signals = applyEvents(s, events as IEvent[]);
    expect(s.agents).toEqual(['codex']);
    expect(s.turns).toMatchObject([{ title: 'fix hello', agent: 'codex', files: 1 }]);
    expect(signals.find((x) => x.type === 'turn_done')).toMatchObject({ agent: 'codex' });
  });

  it('shows no change for a patch that failed', () => {
    send('codex', { ...base, hook_event_name: 'PostToolUse', tool_name: 'apply_patch', tool_input: { command: '*** Begin Patch\n*** Update File: a\n@@\n-a\n+b\n*** End Patch' }, tool_response: 'apply_patch verification failed: no such line' });
    expect(readEvents(home)[0].edit).toBeUndefined();
  });

  it('hands a note over after a tool, or keeps it going once when it wants to stop', () => {
    note(base.cwd, base.session_id);
    const out = JSON.parse(send('codex', { ...base, hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'ls' }, tool_response: '' })!);
    expect(out.hookSpecificOutput.hookEventName).toBe('PostToolUse');
    expect(out.hookSpecificOutput.additionalContext).toContain('use a Map');
    note(base.cwd, base.session_id, 'and a test');
    expect(JSON.parse(send('codex', { ...base, hook_event_name: 'Stop', stop_hook_active: false })!)).toMatchObject({ decision: 'block', reason: expect.stringContaining('and a test') });
    note(base.cwd, base.session_id, 'later');
    expect(send('codex', { ...base, hook_event_name: 'Stop', stop_hook_active: true })).toBeNull();
  });

  it('says it wants your permission without repeating the command, and never answers for you', () => {
    expect(send('codex', { ...base, hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'deploy --token SECRET' } })).toBeNull();
    const [e] = readEvents(home);
    expect(e).toMatchObject({ k: 'notify', a: 'codex', nt: 'permission_prompt' });
    expect(JSON.stringify(e)).not.toContain('SECRET');
  });
});

describe('Antigravity', () => {
  const id = 'ec33ebf9-0cba-4100-8142-c61503f6c587';
  const base = { conversationId: id, rootConversationId: id, cwd: '/workspace/project', workspacePaths: ['/workspace/project'], modelName: 'gemini-3.6-flash-medium' };
  const before = (n: number, more = {}) => ({ ...base, hookEventName: 'PreInvocation', invocationNum: n, initialNumSteps: 10, lastUserInput: 'Fix the failing unit test', ...more });
  const stop = (more = {}) => ({ ...base, hookEventName: 'Stop', executionNum: 1, terminationReason: 'NO_TOOL_CALL', error: '', fullyIdle: true, ...more });

  it('takes only the first call to the model of a turn for your message', () => {
    expect(send('antigravity', before(0), 1000)).toBe('{}');
    expect(send('antigravity', before(1), 2000)).toBe('{}');
    expect(send('antigravity', stop(), 3000)).toBe('{"decision":"stop"}');
    // The counter goes on over the whole conversation: after a stop, the next call is a new turn.
    send('antigravity', before(2, { lastUserInput: 'now the docs' }), 4000);
    expect(readEvents(home).map((e) => [e.k, e.p])).toEqual([
      ['prompt', 'Fix the failing unit test'],
      ['stop', undefined],
      ['prompt', 'now the docs'],
    ]);
  });

  it('logs edits, new files and commands', () => {
    send('antigravity', before(0));
    const tool = (name: string, args: unknown, more = {}) => ({ ...base, hookEventName: 'PostToolUse', toolCall: { id: 't', name, args }, stepIdx: 5, result: '', error: '', ...more });
    send('antigravity', tool('edit_file', { Path: '/workspace/project/a.ts', Target: 'old', Replacement: 'new' }));
    send('antigravity', tool('write_file', { Path: '/workspace/project/b.ts', Content: 'hi' }));
    send('antigravity', tool('run_command', { CommandLine: 'npm test' }, { result: 'Command exited with code 0.\n\nCommand output:\nTests  3 passed (3)\n' }));
    send('antigravity', tool('edit_file', { Path: '/workspace/project/a.ts', Target: 'x', Replacement: 'y' }, { error: 'target not found' }));
    const [, a, b, c, failed] = readEvents(home);
    expect(a.edit).toMatchObject({ file: '/workspace/project/a.ts', hunks: [{ old: 'old', new: 'new' }] });
    expect(b.edit).toMatchObject({ file: '/workspace/project/b.ts' });
    expect(c.bash.result).toBe('pass');
    expect(failed.edit).toBeUndefined();
  });

  it('gives a note with the next call to the model, or keeps going when it wants to stop', () => {
    send('antigravity', before(0));
    note(base.cwd, id);
    // PostToolUse takes no text: answering {} there must not use the note up.
    expect(send('antigravity', { ...base, hookEventName: 'PostToolUse', toolCall: { name: 'view_file', args: {} }, result: '' })).toBe('{}');
    expect(JSON.parse(send('antigravity', before(1))!).injectSteps[0].systemMessage.systemMessage).toContain('use a Map');
    note(base.cwd, id, 'one more');
    expect(JSON.parse(send('antigravity', stop())!)).toMatchObject({ decision: 'continue', reason: expect.stringContaining('one more') });
    // Kept going: the same turn, no new message of yours.
    send('antigravity', before(2));
    expect(readEvents(home).filter((e) => e.k === 'prompt')).toHaveLength(1);
  });

  it('counts a subagent’s work in the turn it belongs to, and its stop as nothing', () => {
    send('antigravity', before(0));
    const sub = { conversationId: 'sub-1' };
    expect(send('antigravity', before(0, sub))).toBe('{}');
    send('antigravity', { ...base, ...sub, hookEventName: 'PostToolUse', toolCall: { name: 'write_file', args: { Path: '/workspace/project/c.ts', Content: 'x' } }, result: '' });
    expect(send('antigravity', stop(sub))).toBe('{"decision":"stop"}');
    expect(readEvents(home).map((e) => [e.k, e.sid])).toEqual([
      ['prompt', id],
      ['tool', id],
    ]);
  });

  it('logs a turn that ended on an error', () => {
    send('antigravity', before(0));
    expect(send('antigravity', stop({ terminationReason: 'ERROR', error: 'quota exceeded' }))).toBe('{"decision":"stop"}');
    expect(readEvents(home)[1]).toMatchObject({ k: 'stop', err: 'unknown', why: 'quota exceeded' });
  });
});

describe('Gemini CLI and Qwen Code', () => {
  const base = { session_id: 'g1', cwd: '/proj', timestamp: '2026-12-23T10:00:00Z' };
  const fileDiff = 'Index: a.ts\n===\n--- a.ts\tCurrent\n+++ a.ts\tProposed\n@@ -3,2 +3,2 @@\n keep\n-old\n+new\n';

  it('reads the unified diff they show you', () => {
    expect(readUnified(fileDiff)).toEqual([{ oldStart: 3, newStart: 3, lines: [' keep', '-old', '+new'] }]);
  });

  it('adds what the diff they show passes over: tabs that became spaces', () => {
    // Qwen Code 0.31 makes its diffs with white space ignored, as Gemini CLI once did. Both give the whole file as well.
    const before = 'all:\n\t@echo old\n\t@echo done\n';
    const after = 'all:\n  @echo new\n  @echo done\n';
    const shown = 'Index: Makefile\n===\n--- Makefile\tCurrent\n+++ Makefile\tProposed\n@@ -1,3 +1,3 @@\n all:\n-\t@echo old\n+  @echo new\n \t@echo done\n';
    send('gemini', { ...base, hook_event_name: 'AfterTool', tool_name: 'write_file', tool_input: { file_path: '/proj/Makefile', content: after }, tool_response: { llmContent: 'ok', returnDisplay: { fileDiff: shown, filePath: '/proj/Makefile', originalContent: before, newContent: after } } });
    const { patch } = readEvents(home)[0].edit;
    expect(patch.flatMap((h: { lines: string[] }) => h.lines)).toEqual([' all:', '-\t@echo old', '+  @echo new', '-\t@echo done', '+  @echo done']);
  });

  it('logs a Gemini turn and answers in its words', () => {
    send('gemini', { ...base, hook_event_name: 'BeforeAgent', prompt: 'fix it' });
    send('gemini', { ...base, hook_event_name: 'AfterTool', tool_name: 'replace', tool_input: { file_path: '/proj/a.ts', old_string: 'old', new_string: 'new' }, tool_response: { llmContent: 'ok', returnDisplay: { fileDiff, filePath: '/proj/a.ts', originalContent: 'keep\nold' } } });
    send('gemini', { ...base, hook_event_name: 'AfterTool', tool_name: 'run_shell_command', tool_input: { command: 'npm test' }, tool_response: { llmContent: [{ text: 'Tests  1 failed | 2 passed (3)' }] } });
    send('gemini', { ...base, hook_event_name: 'Notification', notification_type: 'ToolPermission', message: 'x', details: { tool_name: 'run_shell_command', command: 'SECRET' } });
    note(base.cwd, base.session_id);
    expect(JSON.parse(send('gemini', { ...base, hook_event_name: 'AfterAgent', stop_hook_active: false })!)).toMatchObject({ decision: 'deny' });
    expect(send('gemini', { ...base, hook_event_name: 'AfterAgent', stop_hook_active: true })).toBeNull();
    const events = readEvents(home);
    expect(events.map((e) => e.k)).toEqual(['prompt', 'tool', 'tool', 'notify', 'delivered', 'stop']);
    expect(events[1].edit.patch ?? events[1].edit.hunks).toBeTruthy();
    expect(events[2].bash.result).toBe('fail');
    expect(JSON.stringify(events)).not.toContain('SECRET');
  });

  it('takes the note Gemini CLI was kept going with for part of the turn, not for a message of yours', () => {
    send('gemini', { ...base, hook_event_name: 'BeforeAgent', prompt: 'fix it' });
    note(base.cwd, base.session_id);
    const { reason } = JSON.parse(send('gemini', { ...base, hook_event_name: 'AfterAgent', stop_hook_active: false })!);
    // Gemini CLI 0.74 hands the reason to the model as a new message, hook included.
    expect(send('gemini', { ...base, hook_event_name: 'BeforeAgent', prompt: reason })).toBeNull();
    send('gemini', { ...base, hook_event_name: 'AfterAgent', stop_hook_active: true });
    send('gemini', { ...base, hook_event_name: 'BeforeAgent', prompt: 'and the docs' });
    const events = readEvents(home);
    expect(events.map((e) => e.p ?? e.k)).toEqual(['fix it', 'delivered', 'stop', 'and the docs']);
  });

  it('reads Qwen Code’s tools under Claude Code’s event names', () => {
    send('qwen', { ...base, hook_event_name: 'UserPromptSubmit', prompt: 'fix it' });
    send('qwen', { ...base, hook_event_name: 'PostToolUse', tool_name: 'write_file', tool_input: { file_path: '/proj/n.ts', content: 'hi' }, tool_response: { llmContent: 'ok', returnDisplay: { isNewFile: true } } });
    note(base.cwd, base.session_id);
    const out = JSON.parse(send('qwen', { ...base, hook_event_name: 'PostToolUse', tool_name: 'read_file', tool_input: {}, tool_response: { llmContent: 'SECRET FILE' } })!);
    expect(out.hookSpecificOutput).toMatchObject({ hookEventName: 'PostToolUse', additionalContext: expect.stringContaining('use a Map') });
    const events = readEvents(home);
    expect(events[1].edit).toMatchObject({ file: '/proj/n.ts' });
    expect(events.every((e) => e.a === 'qwen')).toBe(true);
    expect(JSON.stringify(events)).not.toContain('SECRET FILE');
  });
});

describe('the hook’s own notes', () => {
  it('keeps one small file per conversation and drops it when the session ends', () => {
    const base = { session_id: '../../evil', cwd: '/proj' };
    send('codex', { ...base, hook_event_name: 'UserPromptSubmit', prompt: 'hi' });
    const marks = path.join(home, 'marks');
    expect(fs.readdirSync(marks)).toHaveLength(1);
    expect(fs.readdirSync(marks)[0]).not.toMatch(/[\\/]/);
    send('codex', { ...base, hook_event_name: 'SessionEnd', reason: 'other' });
    expect(fs.readdirSync(marks)).toHaveLength(0);
  });

  it('leaves none for Claude Code', () => {
    send('claude', { session_id: 's', cwd: '/proj', hook_event_name: 'UserPromptSubmit', prompt: 'hi' });
    expect(fs.existsSync(path.join(home, 'marks'))).toBe(false);
    expect(readEvents(home)[0].a).toBeUndefined();
  });
});
