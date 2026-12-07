import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  addHooks,
  removeHooks,
  hookStatus,
  install,
  uninstall,
  ourHook,
  olderThan,
  portableCommand,
  refreshHooks,
  splitCommandLine,
  HOOK_MARK,
  STATUS_MARK,
} from '../src/install.js';
import { tempDir, tempHome } from './helpers.js';

const userHooks = {
  hooks: {
    PostToolUse: [{ matcher: 'Edit|Write', hooks: [{ type: 'command', command: 'prettier --write' }] }],
    Stop: [{ hooks: [{ type: 'command', command: 'say done' }] }],
  },
  model: 'opus',
};

const exec = { command: 'node', args: ['hook.js', HOOK_MARK] };
/** The events Cowait 1.1 and older hooked. */
const FIVE = ['UserPromptSubmit', 'PostToolUse', 'Stop', 'Notification', 'SessionEnd'];
const ALL = ['UserPromptSubmit', 'PostToolUse', 'Stop', 'StopFailure', 'Notification', 'SessionEnd'];

/** What Cowait 1.1 and older wrote: one shell command line per hook. */
function oldStyle(command: string) {
  const s: any = { hooks: {} };
  for (const ev of FIVE) s.hooks[ev] = [{ ...(ev === 'PostToolUse' ? { matcher: '*' } : {}), hooks: [{ type: 'command', command, timeout: 10 }] }];
  return s;
}

describe('settings merge', () => {
  it('adds all six hooks next to the user’s own, idempotently', () => {
    const once = addHooks(userHooks, exec);
    const twice = addHooks(once, exec);
    expect(twice).toEqual(once);
    expect(hookStatus(once)).toEqual({ installed: ALL, missing: [], later: [], outdated: false });
    expect(once.hooks.PostToolUse[0]).toEqual(userHooks.hooks.PostToolUse[0]);
    expect(once.hooks.PostToolUse[1]).toMatchObject({ matcher: '*' });
    expect(once.model).toBe('opus');
  });

  it('writes the program and its arguments apart, so no shell has to parse them', () => {
    const h = addHooks({}, { command: 'C:\\Program Files\\nodejs\\node.exe', args: ['C:\\x y\\hook.js', HOOK_MARK] }).hooks.Stop[0].hooks[0];
    expect(h).toEqual({ type: 'command', command: 'C:\\Program Files\\nodejs\\node.exe', args: ['C:\\x y\\hook.js', HOOK_MARK], timeout: 10 });
  });

  it('removes only its own entries, old and new', () => {
    expect(removeHooks(addHooks(userHooks, exec))).toEqual(userHooks);
    expect(removeHooks(addHooks({}, exec))).toEqual({});
    expect(removeHooks(oldStyle(`"node" "hook.js" ${HOOK_MARK}`))).toEqual({});
  });

  it('spots hooks written by 1.1 and reads back what they ran', () => {
    const old = oldStyle(`"D:/nodejs/node.exe" "G:/a b/dist/hook.js" ${HOOK_MARK}`);
    // StopFailure came later: not there yet is not an error (install or the next refresh adds it).
    expect(hookStatus(old)).toEqual({ installed: FIVE, missing: [], later: ['StopFailure'], outdated: true });
    const noEnd = addHooks({}, exec);
    delete noEnd.hooks.SessionEnd;
    expect(hookStatus(noEnd).missing).toEqual(['SessionEnd']);
    expect(ourHook(old)).toEqual({ command: 'D:/nodejs/node.exe', args: ['G:/a b/dist/hook.js', HOOK_MARK] });
    expect(ourHook(addHooks(userHooks, exec))).toEqual(exec);
    expect(ourHook(userHooks)).toBeNull();
  });

  it('takes command lines apart the way the shell did', () => {
    expect(splitCommandLine(`"C:/a b/node.exe" "x.js" ${HOOK_MARK}`)).toEqual(['C:/a b/node.exe', 'x.js', HOOK_MARK]);
    expect(splitCommandLine(`'/opt/x y/cowait' hook ${HOOK_MARK}`)).toEqual(['/opt/x y/cowait', 'hook', HOOK_MARK]);
  });

  it('compares versions', () => {
    expect(olderThan([2, 1, 138], [2, 1, 139])).toBe(true);
    expect(olderThan([2, 1, 139], [2, 1, 139])).toBe(false);
    expect(olderThan([2, 2, 0], [2, 1, 139])).toBe(false);
    expect(olderThan([1, 9, 999], [2, 1, 139])).toBe(true);
  });
});

describe('status line command (run by a shell: sh, Git Bash or PowerShell)', () => {
  it('leaves the program unquoted on Windows, where PowerShell would take a quoted one for a string', () => {
    expect(portableCommand('D:\\nodejs\\node.exe', ['G:\\Cowait\\dist\\cli.js', 'statusline', STATUS_MARK], 'node', 'win32')).toBe(
      `D:/nodejs/node.exe G:/Cowait/dist/cli.js statusline ${STATUS_MARK}`,
    );
  });

  it('falls back to the name on PATH for a program with spaces, and single-quotes such arguments', () => {
    expect(portableCommand('C:\\Program Files\\nodejs\\node.exe', ["C:\\Users\\O'Neil Smith\\cli.js", 'statusline'], 'node', 'win32')).toBe(
      `node 'C:/Users/O''Neil Smith/cli.js' statusline`,
    );
  });

  it('quotes for sh elsewhere', () => {
    expect(portableCommand('/usr/bin/node', ["/home/a b/it's/cli.js", 'statusline'], 'node', 'linux')).toBe(`/usr/bin/node '/home/a b/it'\\''s/cli.js' statusline`);
  });
});

describe('install / uninstall on disk', () => {
  let cfgDir: string;
  beforeEach(() => {
    tempHome();
    cfgDir = tempDir('claude-cfg-');
    process.env.CLAUDE_CONFIG_DIR = cfgDir;
  });

  it('backs up, installs, keeps a custom status line, and restores cleanly', () => {
    const file = path.join(cfgDir, 'settings.json');
    const original = { ...userHooks, statusLine: { type: 'command', command: 'my-status' } };
    fs.writeFileSync(file, JSON.stringify(original, null, 2));

    const r = install({ scope: 'user', statusline: true });
    expect(r.backup && fs.existsSync(r.backup)).toBe(true);
    expect(JSON.parse(fs.readFileSync(r.backup!, 'utf8'))).toEqual(original);
    expect(r.statusline).toBe('kept-existing');
    let s = JSON.parse(fs.readFileSync(file, 'utf8'));
    expect(hookStatus(s).missing).toEqual([]);
    expect(s.statusLine.command).toBe('my-status');
    const hook = s.hooks.Stop[1].hooks[0];
    expect(hook.command).toBe(process.execPath);
    expect(hook.args).toEqual([path.join(path.resolve(__dirname, '..'), 'dist', 'hook.js'), HOOK_MARK]);

    const forced = install({ scope: 'user', statusline: true, force: true });
    expect(forced.statusline).toBe('set');
    s = JSON.parse(fs.readFileSync(file, 'utf8'));
    expect(s.statusLine.command).toContain(STATUS_MARK);

    expect(uninstall({ scope: 'user' }).changed).toBe(true);
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual(original);
  });

  it('keeps backups out of the project: a stray file there could get committed with the user’s local settings', () => {
    const proj = tempDir('proj-');
    const local = path.join(proj, '.claude', 'settings.local.json');
    fs.mkdirSync(path.dirname(local));
    fs.writeFileSync(local, JSON.stringify({ env: { SECRET: 'x' } }));
    const a = install({ scope: 'project', cwd: proj });
    const b = install({ scope: 'project', cwd: proj });
    const c = uninstall({ scope: 'project', cwd: proj });
    expect(fs.readdirSync(path.dirname(local))).toEqual(['settings.local.json']);
    const backups = [a.backup!, b.backup!, c.backup!];
    expect(new Set(backups).size).toBe(3); // the same second never overwrites the first, pre-Cowait copy
    for (const f of backups) expect(path.dirname(f)).toBe(path.join(process.env.COWAIT_HOME!, 'backups'));
    expect(path.basename(a.backup!).startsWith(`project-${path.basename(proj)}-settings.local.json-`)).toBe(true);
    expect(path.basename(a.backup!)).toMatch(/-\d{8}-\d{6}$/);
    expect(JSON.parse(fs.readFileSync(a.backup!, 'utf8'))).toEqual({ env: { SECRET: 'x' } });
    expect(JSON.parse(fs.readFileSync(local, 'utf8'))).toEqual({ env: { SECRET: 'x' } });
  });

  it('creates settings.json when there is none, and refuses broken JSON', () => {
    const file = path.join(cfgDir, 'settings.json');
    expect(install({ scope: 'user' }).backup).toBeUndefined();
    expect(hookStatus(JSON.parse(fs.readFileSync(file, 'utf8'))).missing).toEqual([]);
    fs.writeFileSync(file, '{ broken');
    expect(() => install({ scope: 'user' })).toThrow(/Cannot parse/);
  });
});

describe('settings.json saved with a BOM', () => {
  it('still parses and installs', () => {
    tempHome();
    const dir = tempDir('claude-cfg-');
    process.env.CLAUDE_CONFIG_DIR = dir;
    fs.writeFileSync(path.join(dir, 'settings.json'), '﻿' + JSON.stringify({ model: 'opus' }));
    install({ scope: 'user' });
    const s = JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'));
    expect(s.model).toBe('opus');
    expect(hookStatus(s).missing).toEqual([]);
  });
});

describe('hooks written by 1.1 or older are brought up to date', () => {
  let cfgDir: string;
  let file: string;
  let home: string;
  const recent = () => [2, 1, 340] as [number, number, number];
  beforeEach(() => {
    home = tempHome();
    cfgDir = tempDir('claude-cfg-');
    process.env.CLAUDE_CONFIG_DIR = cfgDir;
    file = path.join(cfgDir, 'settings.json');
  });

  it('rewrites them in place on Windows, with a backup, and only once', () => {
    const old = { ...oldStyle(`"D:/nodejs/node.exe" "G:/a b/dist/hook.js" ${HOOK_MARK}`), model: 'opus' };
    old.hooks.Stop.unshift({ hooks: [{ type: 'command', command: 'say done' }] });
    fs.writeFileSync(file, JSON.stringify(old));
    const r = refreshHooks('user', undefined, { platform: 'win32', version: recent });
    expect(r?.file).toBe(file);
    // The backup goes in Cowait's folder: next to a project's settings it would be a stray file in the user's repo.
    expect(path.dirname(r!.backup)).toBe(path.join(home, 'backups'));
    expect(fs.readdirSync(cfgDir)).toEqual(['settings.json']);
    expect(JSON.parse(fs.readFileSync(r!.backup, 'utf8'))).toEqual(old);
    const s = JSON.parse(fs.readFileSync(file, 'utf8'));
    expect(hookStatus(s)).toEqual({ installed: ALL, missing: [], later: [], outdated: false });
    expect(ourHook(s)).toEqual({ command: 'D:/nodejs/node.exe', args: ['G:/a b/dist/hook.js', HOOK_MARK] });
    expect(s.hooks.Stop[0]).toEqual({ hooks: [{ type: 'command', command: 'say done' }] });
    expect(s.model).toBe('opus');
    expect(refreshHooks('user', undefined, { platform: 'win32', version: recent })).toBeNull();
  });

  it('fixes our status line too, and leaves someone else’s alone', () => {
    const ours = { ...addHooks({}, exec), statusLine: { type: 'command', command: `"D:/nodejs/node.exe" "G:/Cowait/dist/cli.js" statusline ${STATUS_MARK}`, padding: 0 } };
    fs.writeFileSync(file, JSON.stringify(ours));
    expect(refreshHooks('user', undefined, { platform: 'win32', version: recent })).not.toBeNull();
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).statusLine).toEqual({ type: 'command', command: `D:/nodejs/node.exe G:/Cowait/dist/cli.js statusline ${STATUS_MARK}`, padding: 0 });
    fs.writeFileSync(file, JSON.stringify({ ...addHooks({}, exec), statusLine: { type: 'command', command: '"C:/my status.exe"' } }));
    expect(refreshHooks('user', undefined, { platform: 'win32', version: recent })).toBeNull();
  });

  it('leaves them alone where sh runs them, for a Claude Code too old for the new form, and in broken JSON', () => {
    const old = JSON.stringify(oldStyle(`"/usr/bin/node" "/opt/cowait/dist/hook.js" ${HOOK_MARK}`));
    fs.writeFileSync(file, old);
    expect(refreshHooks('user', undefined, { platform: 'darwin', version: recent })).toBeNull();
    expect(refreshHooks('user', undefined, { platform: 'win32', version: () => [2, 1, 100] })).toBeNull();
    expect(fs.readFileSync(file, 'utf8')).toBe(old);
    fs.writeFileSync(file, '{ broken');
    expect(refreshHooks('user', undefined, { platform: 'win32', version: recent })).toBeNull();
  });

  it('does nothing when there is no settings file or nothing of ours', () => {
    expect(refreshHooks('user', undefined, { platform: 'win32', version: recent })).toBeNull();
    fs.writeFileSync(file, JSON.stringify(userHooks));
    expect(refreshHooks('user', undefined, { platform: 'win32', version: recent })).toBeNull();
  });

  it('keeps a settings.json that is a link a link', () => {
    const real = path.join(tempDir('dotfiles-'), 'settings.json');
    fs.writeFileSync(real, JSON.stringify(oldStyle(`"node" "hook.js" ${HOOK_MARK}`)));
    try {
      fs.symlinkSync(real, file, 'file');
    } catch {
      return; // no symlink rights (Windows without developer mode)
    }
    refreshHooks('user', undefined, { platform: 'win32', version: recent });
    expect(fs.lstatSync(file).isSymbolicLink()).toBe(true);
    expect(hookStatus(JSON.parse(fs.readFileSync(real, 'utf8'))).outdated).toBe(false);
  });
});
