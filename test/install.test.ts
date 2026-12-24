import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  addHooks,
  claudeVersion,
  removeHooks,
  hookExec,
  hookStatus,
  hooksOff,
  install,
  lineCommand,
  statuslineCommand,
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
const ALL = ['UserPromptSubmit', 'PostToolUse', 'PostToolUseFailure', 'Stop', 'StopFailure', 'Notification', 'SessionEnd'];

/** What Cowait 1.1 and older wrote: one shell command line per hook. */
function oldStyle(command: string) {
  const s: any = { hooks: {} };
  for (const ev of FIVE) s.hooks[ev] = [{ ...(ev === 'PostToolUse' ? { matcher: '*' } : {}), hooks: [{ type: 'command', command, timeout: 10 }] }];
  return s;
}

describe('settings merge', () => {
  it('adds all seven hooks next to the user’s own, idempotently', () => {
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
    // These two came later: not there yet is not an error (install or the next refresh adds them).
    expect(hookStatus(old)).toEqual({ installed: FIVE, missing: [], later: ['PostToolUseFailure', 'StopFailure'], outdated: true });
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

  it('takes Claude Code’s version from COWAIT_CLAUDE_VERSION when set (the tests never start claude)', () => {
    const saved = process.env.COWAIT_CLAUDE_VERSION;
    try {
      process.env.COWAIT_CLAUDE_VERSION = '2.1.100 (Claude Code)';
      expect(claudeVersion()).toEqual([2, 1, 100]);
      process.env.COWAIT_CLAUDE_VERSION = 'unknown';
      expect(claudeVersion()).toBeNull();
    } finally {
      if (saved === undefined) delete process.env.COWAIT_CLAUDE_VERSION;
      else process.env.COWAIT_CLAUDE_VERSION = saved;
    }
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

  it('writes the one-line command for a Claude Code too old for exec form, which would run bare node', () => {
    const file = path.join(cfgDir, 'settings.json');
    const old = install({ scope: 'user', version: () => [2, 1, 100] });
    let hook = JSON.parse(fs.readFileSync(file, 'utf8')).hooks.Stop[0].hooks[0];
    expect(hook.args).toBeUndefined();
    expect(old.form).toBe('line');
    const e = hookExec();
    expect(hook.command).toBe(portableCommand(e.command, e.args, 'node'));
    // What the shell then runs is our program and script (the panel upgrades it once Claude Code is new enough).
    expect(splitCommandLine(hook.command).map((a) => a.replace(/\\/g, '/'))).toEqual([e.command, ...e.args].map((a) => a.replace(/\\/g, '/')));
    for (const v of [() => null, () => [2, 1, 139] as [number, number, number]]) {
      expect(install({ scope: 'user', version: v }).form).toBe('exec');
      hook = JSON.parse(fs.readFileSync(file, 'utf8')).hooks.Stop[0].hooks[0];
      expect(hook).toMatchObject({ command: e.command, args: e.args });
    }
  });

  it('creates settings.json when there is none, and refuses broken JSON', () => {
    const file = path.join(cfgDir, 'settings.json');
    expect(install({ scope: 'user' }).backup).toBeUndefined();
    expect(hookStatus(JSON.parse(fs.readFileSync(file, 'utf8'))).missing).toEqual([]);
    fs.writeFileSync(file, '{ broken');
    expect(() => install({ scope: 'user' })).toThrow(/Cannot parse/);
  });
});

describe('a project install keeps the per-machine settings file out of git', () => {
  const git = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8' });
  const KEYS = ['GIT_CONFIG_GLOBAL', 'GIT_CONFIG_NOSYSTEM', 'XDG_CONFIG_HOME', 'GIT_CEILING_DIRECTORIES'] as const;
  const saved: Record<string, string | undefined> = {};
  let root: string;
  beforeEach(() => {
    tempHome();
    root = tempDir('git-');
    // Hermetic git: no global excludes Claude Code may have written on this machine, and never
    // climb into the Cowait checkout around data/.test-tmp (which ignores everything in it).
    for (const k of KEYS) saved[k] = process.env[k];
    const cfg = path.join(root, 'gitconfig');
    fs.writeFileSync(cfg, '');
    process.env.GIT_CONFIG_GLOBAL = cfg;
    process.env.GIT_CONFIG_NOSYSTEM = '1';
    process.env.XDG_CONFIG_HOME = path.join(root, 'xdg');
    process.env.GIT_CEILING_DIRECTORIES = root.replace(/\\/g, '/');
  });
  afterEach(() => {
    for (const k of KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });

  it('leaves nothing for `git add -A` to pick up in a fresh repo, and adds the rule once', () => {
    const proj = path.join(root, 'app');
    fs.mkdirSync(proj);
    git(proj, 'init', '-q');
    const r = install({ scope: 'project', cwd: proj, version: () => null });
    expect(fs.existsSync(r.file)).toBe(true);
    expect(git(proj, 'status', '--porcelain', '--untracked-files=all')).toBe('');
    expect(r.excluded && path.resolve(r.excluded)).toBe(path.join(proj, '.git', 'info', 'exclude'));
    install({ scope: 'project', cwd: proj, version: () => null });
    const rules = fs.readFileSync(path.join(proj, '.git', 'info', 'exclude'), 'utf8').split(/\r?\n/);
    expect(rules.filter((l) => l === '**/.claude/settings.local.json')).toHaveLength(1);
  });

  it('works from a subfolder of the repo, and changes nothing when git already ignores the file or there is no repo', () => {
    const repo = path.join(root, 'mono');
    const sub = path.join(repo, 'pkg', 'web');
    fs.mkdirSync(sub, { recursive: true });
    git(repo, 'init', '-q');
    install({ scope: 'project', cwd: sub, version: () => null });
    expect(git(repo, 'status', '--porcelain', '--untracked-files=all')).toBe('');

    const ignored = path.join(root, 'ignored');
    fs.mkdirSync(ignored);
    git(ignored, 'init', '-q');
    fs.writeFileSync(path.join(ignored, '.gitignore'), '.claude/settings.local.json\n');
    const before = fs.readFileSync(path.join(ignored, '.git', 'info', 'exclude'), 'utf8');
    expect(install({ scope: 'project', cwd: ignored, version: () => null }).excluded).toBeUndefined();
    expect(fs.readFileSync(path.join(ignored, '.git', 'info', 'exclude'), 'utf8')).toBe(before);

    const plain = path.join(root, 'plain');
    fs.mkdirSync(plain);
    expect(install({ scope: 'project', cwd: plain, version: () => null }).excluded).toBeUndefined();
  });
});

describe('hooks survive a Node or Cowait upgrade', () => {
  let cfgDir: string;
  let file: string;
  let savedPath: string | undefined;
  const recent = () => [2, 1, 340] as [number, number, number];
  beforeEach(() => {
    tempHome();
    cfgDir = tempDir('claude-cfg-');
    process.env.CLAUDE_CONFIG_DIR = cfgDir;
    file = path.join(cfgDir, 'settings.json');
    savedPath = process.env.PATH;
  });
  afterEach(() => {
    process.env.PATH = savedPath;
  });

  it('names node by the PATH entry that leads to it (Homebrew’s bin/node), not the versioned folder it resolves to', () => {
    // bin -> the folder this node lives in, the way /opt/homebrew/bin/node links into Cellar/node/<version>.
    const bin = path.join(tempDir('brew-'), 'bin');
    fs.symlinkSync(path.dirname(process.execPath), bin, 'junction');
    const entry = path.join(bin, path.basename(process.execPath));
    process.env.PATH = [bin, savedPath].join(path.delimiter);
    expect(hookExec().command).toBe(entry);
    install({ scope: 'user', version: () => null });
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).hooks.Stop[0].hooks[0].command).toBe(entry);
    // Another node first on PATH: keep the one that is running.
    const other = path.join(tempDir('other-'), path.basename(process.execPath));
    fs.writeFileSync(other, '');
    process.env.PATH = [path.dirname(other), bin, savedPath].join(path.delimiter);
    expect(hookExec().command).toBe(process.execPath);
  });

  it('repairs hooks whose node or script was deleted, on every platform, and leaves working ones alone', () => {
    const gone = path.join(tempDir('gone-'), 'Cellar', 'node', '24.1.0', 'bin', 'node');
    for (const platform of ['darwin', 'linux', 'win32'] as NodeJS.Platform[]) {
      fs.writeFileSync(file, JSON.stringify({ ...addHooks({}, { command: gone, args: [path.join(path.dirname(gone), 'hook.js'), HOOK_MARK] }), model: 'opus' }));
      const r = refreshHooks('user', undefined, { platform, version: recent });
      expect(r, platform).not.toBeNull();
      const s = JSON.parse(fs.readFileSync(file, 'utf8'));
      expect(ourHook(s)).toEqual(hookExec());
      expect(hookStatus(s)).toEqual({ installed: ALL, missing: [], later: [], outdated: false });
      expect(s.model).toBe('opus');
      expect(refreshHooks('user', undefined, { platform, version: recent })).toBeNull();
    }
    // The node is there but the package moved (pnpm keeps one folder per version).
    const script = path.join(tempDir('pnpm-'), '.pnpm', 'cowait-cli@1.1.0', 'node_modules', 'cowait-cli', 'dist', 'hook.js');
    fs.writeFileSync(file, JSON.stringify(addHooks({}, { command: process.execPath, args: [script, HOOK_MARK] })));
    expect(refreshHooks('user', undefined, { platform: 'linux', version: recent })).not.toBeNull();
    expect(ourHook(JSON.parse(fs.readFileSync(file, 'utf8')))).toEqual(hookExec());
  });

  it('repairs a deleted one-line hook in the form this Claude Code runs, and our status line too', () => {
    const gone = path.join(tempDir('gone-'), 'node');
    const statusLine = { type: 'command', command: `'${gone}' '${path.join(path.dirname(gone), 'cli.js')}' statusline ${STATUS_MARK}`, padding: 0 };
    fs.writeFileSync(file, JSON.stringify({ ...oldStyle(`"${gone}" "${path.join(path.dirname(gone), 'hook.js')}" ${HOOK_MARK}`), statusLine }));
    expect(refreshHooks('user', undefined, { platform: 'linux', version: () => [2, 1, 100] })).not.toBeNull();
    const s = JSON.parse(fs.readFileSync(file, 'utf8'));
    expect(s.hooks.Stop[0].hooks[0]).toEqual({ type: 'command', command: lineCommand(hookExec()), timeout: 10 });
    expect(s.statusLine).toEqual({ ...statusLine, command: statuslineCommand() });
  });
});

describe('settings that stop Claude Code running our hooks', () => {
  let cfg: string, proj: string, managed: string;
  const put = (file: string, obj: unknown) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(obj));
  };
  beforeEach(() => {
    tempHome();
    cfg = tempDir('claude-cfg-');
    proj = tempDir('proj-');
    managed = tempDir('managed-');
    process.env.CLAUDE_CONFIG_DIR = cfg;
  });

  it('finds the disableAllHooks: true that install keeps next to our five hooks', () => {
    const user = path.join(cfg, 'settings.json');
    fs.writeFileSync(user, '﻿' + JSON.stringify({ disableAllHooks: true }));
    install({ scope: 'user', version: () => null });
    expect(hookStatus(JSON.parse(fs.readFileSync(user, 'utf8'))).missing).toEqual([]);
    expect(hooksOff(proj, managed)).toEqual({ key: 'disableAllHooks', file: user });
  });

  it('follows Claude Code’s precedence: managed, then local, then project, then user', () => {
    expect(hooksOff(proj, managed)).toBeNull();
    put(path.join(cfg, 'settings.json'), { disableAllHooks: true });
    const shared = path.join(proj, '.claude', 'settings.json');
    put(shared, { disableAllHooks: false });
    expect(hooksOff(proj, managed)).toBeNull();
    const local = path.join(proj, '.claude', 'settings.local.json');
    put(local, { disableAllHooks: true });
    expect(hooksOff(proj, managed)).toEqual({ key: 'disableAllHooks', file: local });
    put(path.join(managed, 'managed-settings.json'), { disableAllHooks: false });
    expect(hooksOff(proj, managed)).toBeNull();
    // Drop-in files come after the base file, in name order: the last one wins.
    put(path.join(managed, 'managed-settings.d', '10-a.json'), { allowManagedHooksOnly: false });
    put(path.join(managed, 'managed-settings.d', '20-b.json'), { allowManagedHooksOnly: true });
    expect(hooksOff(proj, managed)).toEqual({ key: 'allowManagedHooksOnly', file: path.join(managed, 'managed-settings.d', '20-b.json') });
  });

  it('shrugs off missing, empty and broken files', () => {
    fs.writeFileSync(path.join(cfg, 'settings.json'), '{ broken');
    put(path.join(proj, '.claude', 'settings.json'), 'not an object');
    fs.writeFileSync(path.join(managed, 'managed-settings.json'), '');
    expect(hooksOff(proj, managed)).toBeNull();
    expect(hooksOff(proj, path.join(managed, 'nowhere'))).toBeNull();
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

  it('removeHooks tolerates non-array entry.hooks without crashing', () => {
    const s = {
      hooks: {
        Stop: [
          { hooks: 'unexpected' },
          { hooks: [{ type: 'command', command: 'node', args: ['hook.js', HOOK_MARK] }] },
        ],
      },
    };
    const next = removeHooks(s);
    expect(next.hooks.Stop).toEqual([{ hooks: 'unexpected' }]);
  });
});

describe('hooks written by 1.1 or older are brought up to date', () => {
  let cfgDir: string;
  let file: string;
  let home: string;
  const recent = () => [2, 1, 340] as [number, number, number];
  // A program and scripts that exist, so these hooks still run (only their form is old).
  const node = process.execPath.replace(/\\/g, '/');
  let script: string;
  let cli: string;
  beforeEach(() => {
    home = tempHome();
    cfgDir = tempDir('claude-cfg-');
    process.env.CLAUDE_CONFIG_DIR = cfgDir;
    file = path.join(cfgDir, 'settings.json');
    const dist = path.join(tempDir('live-'), 'a b', 'dist');
    fs.mkdirSync(dist, { recursive: true });
    script = path.join(dist, 'hook.js').replace(/\\/g, '/');
    cli = path.join(dist, 'cli.js').replace(/\\/g, '/');
    fs.writeFileSync(script, '');
    fs.writeFileSync(cli, '');
  });

  it('rewrites them in place on Windows, with a backup, and only once', () => {
    const old = { ...oldStyle(`"${node}" "${script}" ${HOOK_MARK}`), model: 'opus' };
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
    expect(ourHook(s)).toEqual({ command: node, args: [script, HOOK_MARK] });
    expect(s.hooks.Stop[0]).toEqual({ hooks: [{ type: 'command', command: 'say done' }] });
    expect(s.model).toBe('opus');
    expect(refreshHooks('user', undefined, { platform: 'win32', version: recent })).toBeNull();
  });

  it('fixes our status line too, and leaves someone else’s alone', () => {
    const live = { command: node, args: [script, HOOK_MARK] };
    const ours = { ...addHooks({}, live), statusLine: { type: 'command', command: `"${node}" "${cli}" statusline ${STATUS_MARK}`, padding: 0 } };
    fs.writeFileSync(file, JSON.stringify(ours));
    expect(refreshHooks('user', undefined, { platform: 'win32', version: recent })).not.toBeNull();
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).statusLine).toEqual({ type: 'command', command: portableCommand(node, [cli, 'statusline', STATUS_MARK], 'node', 'win32'), padding: 0 });
    fs.writeFileSync(file, JSON.stringify({ ...addHooks({}, live), statusLine: { type: 'command', command: '"C:/my status.exe"' } }));
    expect(refreshHooks('user', undefined, { platform: 'win32', version: recent })).toBeNull();
  });

  it('leaves them alone where sh runs them, for a Claude Code too old for the new form, and in broken JSON', () => {
    const old = JSON.stringify(oldStyle(`"${node}" "${script}" ${HOOK_MARK}`));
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
