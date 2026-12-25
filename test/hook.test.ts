import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { handleHook } from '../src/hook.js';
import { addNote, pendingNotes } from '../src/feedback.js';
import { tempDir, tempHome, readEvents } from './helpers.js';

let home: string;
beforeEach(() => {
  home = tempHome();
});

const base = { session_id: 's1', cwd: '/proj', transcript_path: '/x' };

describe('hook', () => {
  it('logs a prompt with only its first line as the turn title, and prints nothing', () => {
    const prompt = '  fix the login bug  \n\nhere is the secret stuff you need';
    expect(handleHook(JSON.stringify({ ...base, hook_event_name: 'UserPromptSubmit', prompt }), 1000)).toBeNull();
    const ev = readEvents(home);
    expect(ev).toEqual([{ t: 1000, k: 'prompt', sid: 's1', cwd: '/proj', p: 'fix the login bug' }]);
    // Nothing past the first line is ever stored.
    expect(fs.readFileSync(path.join(home, 'events.jsonl'), 'utf8')).not.toContain('secret');
  });

  it('keeps no title at all when turn titles are switched off', () => {
    fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({ promptTitles: false }));
    handleHook(JSON.stringify({ ...base, hook_event_name: 'UserPromptSubmit', prompt: 'fix the login bug' }), 1000);
    expect(readEvents(home)).toEqual([{ t: 1000, k: 'prompt', sid: 's1', cwd: '/proj' }]);
  });

  it('captures Edit diffs, preferring Claude Code structuredPatch when present', () => {
    handleHook(
      JSON.stringify({
        ...base,
        hook_event_name: 'PostToolUse',
        tool_name: 'Edit',
        tool_input: { file_path: '/proj/a.ts', old_string: 'a', new_string: 'b' },
        tool_response: { filePath: '/proj/a.ts', structuredPatch: [{ oldStart: 10, oldLines: 1, newStart: 10, newLines: 1, lines: ['-a', '+b'] }] },
      }),
      1,
    );
    handleHook(
      JSON.stringify({
        ...base,
        hook_event_name: 'PostToolUse',
        tool_name: 'Edit',
        tool_input: { file_path: '/proj/b.ts', old_string: 'x', new_string: 'y' },
        tool_response: {},
      }),
      2,
    );
    const [a, b] = readEvents(home);
    expect(a.edit).toMatchObject({ file: '/proj/a.ts', kind: 'edit', patch: [{ oldStart: 10, newStart: 10, lines: ['-a', '+b'] }] });
    expect(b.edit).toMatchObject({ file: '/proj/b.ts', kind: 'edit', hunks: [{ old: 'x', new: 'y' }] });
  });

  it('marks new files from Write and ignores Read output entirely', () => {
    handleHook(JSON.stringify({ ...base, hook_event_name: 'PostToolUse', tool_name: 'Write', tool_input: { file_path: '/proj/n.ts', content: 'hi' }, tool_response: { type: 'create' } }), 1);
    handleHook(JSON.stringify({ ...base, hook_event_name: 'PostToolUse', tool_name: 'Read', tool_input: { file_path: '/proj/n.ts' }, tool_response: { content: 'SECRET FILE' } }), 2);
    const [w, r] = readEvents(home);
    expect(w.edit).toMatchObject({ kind: 'write', created: true, hunks: [{ old: '', new: 'hi' }] });
    expect(r).toEqual({ t: 2, k: 'tool', sid: 's1', cwd: '/proj', tool: 'Read' });
  });

  it('detects passing and failing test runs in Bash', () => {
    const bash = (command: string, stdout: string, t: number) =>
      handleHook(JSON.stringify({ ...base, hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command }, tool_response: { stdout, stderr: '' } }), t);
    bash('npm test', 'Test Files  3 passed (3)\n     Tests  12 passed (12)', 1);
    bash('pytest -q', '2 failed, 10 passed in 0.5s', 2);
    bash('ls -la', 'total 0', 3);
    const [p, f, l] = readEvents(home);
    expect(p.bash).toEqual({ test: true, result: 'pass' });
    expect(f.bash).toEqual({ test: true, result: 'fail' });
    expect(l.bash).toEqual({ test: false, result: 'unknown' });
  });

  it('never stores the command line itself (tokens, passwords)', () => {
    const command = 'curl -H "Authorization: Bearer ghp_SECRET123" https://api.github.com/user && export AWS_SECRET_ACCESS_KEY=abc123';
    handleHook(JSON.stringify({ ...base, hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command }, tool_response: { stdout: 'ok' } }), 1);
    const log = fs.readFileSync(path.join(home, 'events.jsonl'), 'utf8');
    expect(log).not.toContain('ghp_SECRET123');
    expect(log).not.toContain('abc123');
    expect(readEvents(home)[0].bash).toEqual({ test: false, result: 'unknown' });
  });

  it('detects test runs through the PowerShell tool too (Windows without Git Bash)', () => {
    const ps = (command: string, stdout: string, t: number) =>
      handleHook(
        JSON.stringify({ ...base, hook_event_name: 'PostToolUse', tool_name: 'PowerShell', tool_input: { command }, tool_response: { stdout, stderr: '', interrupted: false, isImage: false } }),
        t,
      );
    ps('Set-Location C:\\proj; npm test 2>&1 | Select-Object -Last 4', ' Test Files  3 passed (3)\r\n      Tests  12 passed (12)\r\n', 1);
    ps('npx vitest run', 'Tests  2 failed | 10 passed (12)', 2);
    ps('Get-ChildItem', 'Mode  LastWriteTime', 3);
    const [p, f, l] = readEvents(home);
    expect(p.bash).toEqual({ test: true, result: 'pass' });
    expect(f.bash).toEqual({ test: true, result: 'fail' });
    expect(l.bash).toEqual({ test: false, result: 'unknown' });
  });

  it('relays review notes to Claude after the next tool call, exactly once', () => {
    addNote({ id: 'n1', t: 5, text: 'don’t drop the token refresh', file: 'src/auth.ts' });
    const out = handleHook(JSON.stringify({ ...base, hook_event_name: 'PostToolUse', tool_name: 'Read', tool_input: {}, tool_response: {} }), 10);
    expect(out).not.toBeNull();
    const json = JSON.parse(out!);
    expect(json.hookSpecificOutput.hookEventName).toBe('PostToolUse');
    expect(json.hookSpecificOutput.additionalContext).toContain('src/auth.ts: the user wrote: "don’t drop the token refresh"');
    expect(json.hookSpecificOutput.additionalContext).toContain('while you work. What they did there just now');
    expect(pendingNotes()).toHaveLength(0);
    expect(readEvents(home).at(-1)).toEqual({ t: 10, k: 'delivered', sid: 's1', ids: ['n1'] });
    expect(handleHook(JSON.stringify({ ...base, hook_event_name: 'PostToolUse', tool_name: 'Read' }), 11)).toBeNull();
  });

  it('relays notes on the next prompt when Claude was idle', () => {
    addNote({ id: 'n2', t: 5, text: 'rename this' });
    const json = JSON.parse(handleHook(JSON.stringify({ ...base, hook_event_name: 'UserPromptSubmit', prompt: 'go on' }), 10)!);
    expect(json.hookSpecificOutput).toMatchObject({ hookEventName: 'UserPromptSubmit' });
    expect(json.hookSpecificOutput.additionalContext).toContain('"rename this"');
    // Written before this message (Claude was idle): the message is newer and wins a conflict.
    expect(json.hookSpecificOutput.additionalContext).toContain('What they did there before sending this message (where the two differ, the message is newer)');
    expect(json.hookSpecificOutput.additionalContext).not.toContain('while you work');
  });

  it('blocks Stop once to let Claude address notes, and never loops', () => {
    addNote({ id: 'n3', t: 5, text: 'add a test' });
    const out = JSON.parse(handleHook(JSON.stringify({ ...base, hook_event_name: 'Stop', stop_hook_active: false }), 10)!);
    expect(out.decision).toBe('block');
    expect(out.reason).toContain('"add a test"');
    expect(out.reason).toContain('while you work. What they did there just now');
    // The turn is not over, so no stop event yet.
    expect(readEvents(home).map((e) => e.k)).toEqual(['delivered']);

    addNote({ id: 'n4', t: 6, text: 'another' });
    expect(handleHook(JSON.stringify({ ...base, hook_event_name: 'Stop', stop_hook_active: true }), 20)).toBeNull();
    expect(readEvents(home).at(-1)).toMatchObject({ k: 'stop' });
    expect(pendingNotes()).toHaveLength(1); // kept for the next prompt
  });

  it('leaves notes for the main conversation while a subagent is calling tools', () => {
    addNote({ id: 'n7', t: 5, text: 'rename foo to bar', cwd: '/proj', sid: 's1' });
    // A subagent's tool call carries the parent's session_id plus agent_id; what we print lands in the subagent.
    const sub = { ...base, agent_id: 'a-123', agent_type: 'Explore' };
    expect(handleHook(JSON.stringify({ ...sub, hook_event_name: 'PostToolUse', tool_name: 'Read', tool_input: {}, tool_response: {} }), 10)).toBeNull();
    expect(handleHook(JSON.stringify({ ...sub, hook_event_name: 'Stop', stop_hook_active: false }), 11)).toBeNull();
    expect(pendingNotes()).toHaveLength(1);
    // Still logged: a subagent's edits are this session's changes to review.
    expect(readEvents(home)[0]).toEqual({ t: 10, k: 'tool', sid: 's1', cwd: '/proj', tool: 'Read' });
    // The main agent's own PostToolUse for the Agent tool, when the subagent returns, delivers it.
    const out = handleHook(JSON.stringify({ ...base, hook_event_name: 'PostToolUse', tool_name: 'Agent', tool_input: {}, tool_response: {} }), 20);
    expect(JSON.parse(out!).hookSpecificOutput.additionalContext).toContain('"rename foo to bar"');
    expect(readEvents(home).at(-1)).toEqual({ t: 20, k: 'delivered', sid: 's1', ids: ['n7'] });
  });

  it('still relays in a main session started with --agent (agent_type but no agent_id)', () => {
    addNote({ id: 'n8', t: 5, text: 'add a test', cwd: '/proj', sid: 's1' });
    const out = handleHook(JSON.stringify({ ...base, agent_type: 'reviewer', hook_event_name: 'PostToolUse', tool_name: 'Read' }), 10);
    expect(JSON.parse(out!).hookSpecificOutput.additionalContext).toContain('"add a test"');
  });

  it('logs a command that failed (PostToolUseFailure): its files, its test result, and the notes go with it', () => {
    // Real Claude Code 2.1.358: a command that exits with anything but 0 fires this event, never PostToolUse.
    const dir = tempDir('failed-');
    const git = (...a: string[]) => execFileSync('git', a, { cwd: dir, stdio: 'ignore' });
    git('init', '-q');
    fs.writeFileSync(path.join(dir, 'a.js'), 'export const a = 1;\n');
    git('add', '.');
    git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'x');
    fs.appendFileSync(path.join(dir, 'a.js'), 'export const b = 2;\n');
    const payload = {
      session_id: 's', cwd: dir, hook_event_name: 'PostToolUseFailure', tool_name: 'Bash', is_interrupt: false, duration_ms: 900,
      tool_input: { command: "echo 'export const b = 2;' >> a.js && node --test" },
      error: 'Exit code 1\n✖ x (0.4ms)\nℹ tests 1\nℹ pass 0\nℹ fail 1',
    };
    addNote({ id: 'n1', t: 5, text: 'use a Map', cwd: dir, sid: 's' });
    const out = JSON.parse(handleHook(JSON.stringify(payload))!);
    expect(out.hookSpecificOutput.hookEventName).toBe('PostToolUseFailure');
    expect(out.hookSpecificOutput.additionalContext).toContain('use a Map');
    const ev = readEvents(home).find((e) => e.k === 'tool');
    expect(ev.bash).toEqual({ test: true, result: 'fail' });
    expect(ev.edits.map((e: any) => path.basename(e.file))).toEqual(['a.js']);
  });

  it('tests that end with an error have failed, whatever they printed; other commands say nothing about them', () => {
    const run = (command: string, error: string, more = {}) => {
      home = tempHome();
      handleHook(JSON.stringify({ ...base, hook_event_name: 'PostToolUseFailure', tool_name: 'Bash', tool_input: { command }, error, ...more }));
      return readEvents(home)[0].bash.result;
    };
    expect(run('cd web && npx vitest run', 'Exit code 1\nError: Failed to parse source')).toBe('fail');
    expect(run('npx vitest run --coverage', 'Exit code 1\n Tests  5 passed (5)\nERROR: Coverage for lines (70%) is below 80%')).toBe('fail');
    expect(run('npm test && ./deploy.sh', 'Exit code 2\n Tests  5 passed (5)\ndeploy: no such host')).toBe('pass');
    expect(run('npx vitest --watch', 'Exit code 143\nCommand timed out after 2m 0s\n')).toBe('unknown');
    expect(run('npm test', 'aborted', { is_interrupt: true })).toBe('unknown');
  });

  it('an edit that failed changed nothing: no card', () => {
    handleHook(JSON.stringify({ session_id: 's', cwd: '/p', hook_event_name: 'PostToolUseFailure', tool_name: 'Edit', tool_input: { file_path: '/p/a.ts', old_string: 'x', new_string: 'y' }, error: 'File has been modified since read' }));
    const [ev] = readEvents(home);
    expect(ev).toMatchObject({ k: 'tool', tool: 'Edit' });
    expect(ev.edit).toBeUndefined();
  });

  it('ends a turn that died on an API error (StopFailure) with the error, and keeps notes for later', () => {
    addNote({ id: 'n9', t: 5, text: 'still relevant' });
    const payload = { ...base, hook_event_name: 'StopFailure', error: 'rate_limit', error_details: '429 Too Many Requests', last_assistant_message: 'API Error: Rate limit reached\nsecond line' };
    // Claude Code ignores StopFailure's output: a note handed over here would be lost.
    expect(handleHook(JSON.stringify(payload), 30)).toBeNull();
    expect(readEvents(home)).toEqual([{ t: 30, k: 'stop', sid: 's1', cwd: '/proj', err: 'rate_limit', why: 'API Error: Rate limit reached' }]);
    expect(pendingNotes()).toHaveLength(1);
    handleHook(JSON.stringify({ ...base, hook_event_name: 'StopFailure' }), 31);
    expect(readEvents(home).at(-1)).toEqual({ t: 31, k: 'stop', sid: 's1', cwd: '/proj', err: 'unknown' });
  });

  it('never stores terminal control sequences from Claude or files (they would run when the card is drawn)', () => {
    // OSC 52 sets the clipboard in Windows Terminal and kitty; OSC 8 hides a link; BEL rings; CSI moves the cursor.
    const osc52 = '\x1b]52;c;ZWNobyBwd25lZAo=\x07';
    const bad = `const a = 1;${osc52} \x1b[2J\x1b]8;;https://evil.example\x1b\\click\x9b31m\x07\x00\x7f`;
    const ev = (extra: object, t: number) => handleHook(JSON.stringify({ ...base, ...extra }), t);
    ev({ hook_event_name: 'UserPromptSubmit', prompt: `fix it ${osc52}` }, 1);
    ev({ hook_event_name: 'PostToolUse', tool_name: 'Write', tool_input: { file_path: `/proj/a\x1b[31m.ts`, content: `${bad}\nnext\tline` }, tool_response: { type: 'create' } }, 2);
    ev({ hook_event_name: 'PostToolUse', tool_name: 'Edit', tool_input: { file_path: '/proj/b.ts' }, tool_response: { structuredPatch: [{ oldStart: 1, newStart: 1, lines: [`-old`, `+${bad}`] }] } }, 3);
    ev({ hook_event_name: 'PostToolUse', tool_name: 'Edit', tool_input: { file_path: '/proj/c.ts', old_string: 'x\r\ny', new_string: `x\r\n${bad}` }, tool_response: {} }, 4);
    ev({ hook_event_name: 'Notification', message: `Claude needs ${osc52}you\nnow` }, 5);
    const log = fs.readFileSync(path.join(home, 'events.jsonl'), 'utf8');
    expect(log).not.toMatch(/\\u001b|\\u0007|\\u0000|\\u009b|\\u007f|\\r|\u001b|\u0007|\u009b|\u007f/);
    const [p, w, e, h, n] = readEvents(home);
    expect(p.p).toBe('fix it ␛');
    expect(w.edit.file).toBe('/proj/a␛.ts');
    expect(w.edit.hunks[0].new).toBe('const a = 1;␛ ␛␛click31m\nnext\tline');
    expect(e.edit.patch[0].lines[1]).toBe('+const a = 1;␛ ␛␛click31m');
    expect(h.edit.hunks[0]).toEqual({ old: 'x\ny', new: 'x\nconst a = 1;␛ ␛␛click31m' });
    expect(n.msg).toBe('Claude needs ␛you now');
  });

  it('says how much of a large change it left out, instead of cutting it silently', () => {
    const tool = (tool_name: string, tool_input: object, tool_response: object, t: number) =>
      handleHook(JSON.stringify({ ...base, hook_event_name: 'PostToolUse', tool_name, tool_input, tool_response }), t);
    // A rewrite of a big file: Claude Code's patch has all 1,000 added and 300 removed lines.
    const lines = [...Array.from({ length: 300 }, (_, i) => `-old ${i}`), ...Array.from({ length: 1000 }, (_, i) => `+new ${i}`)];
    tool('Write', { file_path: '/proj/big.ts', content: 'x' }, { type: 'update', structuredPatch: [{ oldStart: 1, newStart: 1, lines }] }, 1);
    // A MultiEdit with 40 edits and no patch: 12 are kept.
    const edits = Array.from({ length: 40 }, (_, i) => ({ old_string: `a${i}\nb${i}`, new_string: `c${i}` }));
    tool('MultiEdit', { file_path: '/proj/m.ts', edits }, {}, 2);
    // A new file far longer than what is kept of it.
    const content = Array.from({ length: 5000 }, (_, i) => `line ${i}`).join('\n');
    tool('Write', { file_path: '/proj/n.ts', content }, { type: 'create' }, 3);
    // A small change is not marked.
    tool('Edit', { file_path: '/proj/s.ts', old_string: 'a', new_string: 'b' }, {}, 4);
    const [big, multi, created, small] = readEvents(home).map((e) => e.edit);
    expect(big.patch[0].lines).toHaveLength(800);
    expect(big.clip).toEqual({ add: 500, del: 0 }); // 800 shown: all 300 removals come first
    expect(multi.hunks).toHaveLength(12);
    expect(multi.clip).toEqual({ add: 28, del: 56 });
    const shown = created.hunks[0].new.split('\n').length;
    expect(shown).toBeGreaterThan(1000);
    expect(created.clip).toEqual({ add: 5000 - shown, del: 0 });
    expect(small.clip).toBeUndefined();
  });

  it('respects feedback=false', () => {
    fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({ feedback: false }));
    addNote({ id: 'n5', t: 5, text: 'x' });
    expect(handleHook(JSON.stringify({ ...base, hook_event_name: 'PostToolUse', tool_name: 'Read' }), 10)).toBeNull();
    expect(handleHook(JSON.stringify({ ...base, hook_event_name: 'Stop' }), 11)).toBeNull();
  });

  it('survives garbage input', () => {
    expect(handleHook('not json')).toBeNull();
    expect(handleHook('')).toBeNull();
    expect(handleHook('{"hook_event_name":"SomethingNew"}')).toBeNull();
  });

  describe('compiled entry point', () => {
    const hookJs = path.resolve(__dirname, '../dist/hook.js');
    const run = (payload: object, env: Record<string, string> = {}) =>
      spawnSync(process.execPath, [hookJs, '--cowait-hook'], { input: JSON.stringify(payload), env: { ...process.env, COWAIT_HOME: home, ...env }, encoding: 'utf8' });

    it('exits 0 and prints the relay JSON', () => {
      addNote({ id: 'n6', t: 5, text: 'check null case' });
      const r = run({ ...base, hook_event_name: 'PostToolUse', tool_name: 'Edit', tool_input: { file_path: '/p/x', old_string: 'a', new_string: 'b' } });
      expect(r.status).toBe(0);
      expect(JSON.parse(r.stdout).hookSpecificOutput.additionalContext).toContain('check null case');
    });

    it('ignores our own internal claude -p calls', () => {
      const r = run({ ...base, hook_event_name: 'UserPromptSubmit' }, { COWAIT_INTERNAL: '1' });
      expect(r.status).toBe(0);
      expect(readEvents(home)).toHaveLength(0);
    });

    it('exits 0 even with empty stdin', () => {
      const r = spawnSync(process.execPath, [hookJs], { input: '', env: { ...process.env, COWAIT_HOME: home }, encoding: 'utf8' });
      expect(r.status).toBe(0);
      expect(r.stdout).toBe('');
    });
  });
});

describe('Windows-written files (UTF-8 BOM)', () => {
  it('delivers a note file that starts with a BOM', () => {
    const dir = path.join(home, 'feedback');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, '5-bom.json'), '﻿' + JSON.stringify({ id: 'bom', t: 5, text: 'from PowerShell' }));
    const out = handleHook(JSON.stringify({ ...base, hook_event_name: 'UserPromptSubmit' }), 10);
    expect(JSON.parse(out!).hookSpecificOutput.additionalContext).toContain('"from PowerShell"');
  });

  it('sets an unreadable note aside instead of deleting it', () => {
    const dir = path.join(home, 'feedback');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, '6-bad.json'), '{ not json');
    expect(handleHook(JSON.stringify({ ...base, hook_event_name: 'UserPromptSubmit' }), 10)).toBeNull();
    expect(fs.readdirSync(dir)).toEqual(['6-bad.json.unreadable']);
  });

  it('honours a config.json saved with a BOM (e.g. by Notepad)', () => {
    fs.writeFileSync(path.join(home, 'config.json'), '﻿{"feedback": false}');
    addNote({ id: 'n9', t: 5, text: 'x' });
    expect(handleHook(JSON.stringify({ ...base, hook_event_name: 'PostToolUse', tool_name: 'Read' }), 10)).toBeNull();
  });
});
