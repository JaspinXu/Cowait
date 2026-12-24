import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { AGENT_IDS, type AgentId } from '../src/agents.js';
import {
  addToolHooks,
  defaultTools,
  foundTools,
  hookedTools,
  installTool,
  refreshTools,
  removeToolHooks,
  runToolHook,
  samplePrompt,
  shellLine,
  toolChoices,
  toolNamed,
  toolSettingsPath,
  toolStatus,
  uninstallTool,
  unreadableHooks,
} from '../src/tools.js';
import { HOOK_MARK } from '../src/install.js';
import { readEvents, tempDir, tempHome } from './helpers.js';

const OTHERS = AGENT_IDS.filter((id): id is Exclude<AgentId, 'claude'> => id !== 'claude');
const read = (f: string) => JSON.parse(fs.readFileSync(f, 'utf8'));
const put = (f: string, v: unknown) => {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v));
};

// Every settings file of this machine's user is out of reach: a throwaway home folder.
let cwd: string;
const saved: Record<string, string | undefined> = {};
beforeEach(() => {
  tempHome();
  cwd = tempDir('tools-proj-');
  const user = tempDir('tools-user-');
  for (const [k, v] of Object.entries({ HOME: user, USERPROFILE: user, CODEX_HOME: undefined, CLAUDE_CONFIG_DIR: path.join(user, '.claude') })) {
    saved[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});
afterEach(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

describe('which tools', () => {
  it('knows the names people type', () => {
    expect(['claude-code', 'Codex', 'agy', 'gemini-cli', 'qwen'].map(toolNamed)).toEqual(['claude', 'codex', 'antigravity', 'gemini', 'qwen']);
    expect(toolNamed('--project')).toBeUndefined();
  });

  it('means Claude Code by default, and the others only where it is not', () => {
    expect(defaultTools([])).toEqual(['claude']);
    expect(defaultTools(['claude', 'codex'])).toEqual(['claude']);
    expect(defaultTools(['codex', 'gemini'])).toEqual(['codex', 'gemini']);
    expect(toolChoices(['claude'])).toEqual([['claude']]);
    expect(toolChoices(['claude', 'codex'])).toEqual([['claude'], ['codex'], ['claude', 'codex']]);
    expect(toolChoices(['codex', 'gemini'])).toEqual([['codex', 'gemini'], ['codex'], ['gemini']]);
  });

  it('finds a tool by its program or by the folder only it makes', () => {
    const bin = tempDir('tools-bin-');
    fs.writeFileSync(path.join(bin, process.platform === 'win32' ? 'gemini.cmd' : 'gemini'), '', { mode: 0o755 });
    fs.mkdirSync(path.join(process.env.HOME!, '.codex'));
    expect(foundTools({ PATH: bin, PATHEXT: '.EXE;.CMD' })).toEqual(['codex', 'gemini']);
    expect(foundTools({ COWAIT_TOOLS: 'qwen,claude' })).toEqual(['claude', 'qwen']);
    expect(foundTools({ COWAIT_TOOLS: '' })).toEqual([]);
  });
});

describe.each(OTHERS)('%s settings', (id) => {
  const mine = { hooks: { Stop: [{ hooks: [{ type: 'command', command: 'say done' }] }] }, other: { Stop: [] }, theme: 'dark' };

  it('gets our hooks next to the user’s own, once, and gives them back unchanged', () => {
    const once = addToolHooks(id, mine);
    expect(addToolHooks(id, once)).toEqual(once);
    expect(JSON.stringify(once)).toContain(`--agent=${id}`);
    expect(once.hooks.Stop[0]).toEqual(mine.hooks.Stop[0]);
    expect(removeToolHooks(id, once)).toEqual(mine);
  });

  it('is written, seen, and removed again in both places', () => {
    for (const scope of ['project', 'user'] as const) {
      const file = toolSettingsPath(id, scope, cwd);
      expect(installTool(id, { scope, cwd, trial: false }).file).toBe(file);
      const st = toolStatus(id, scope, cwd);
      expect(st.missing).toEqual([]);
      expect(st.gone).toBeNull();
      expect(st.exec!.args).toContain(HOOK_MARK);
      expect(hookedTools(cwd)).toEqual([id]);
      expect(uninstallTool(id, { scope, cwd }).changed).toBe(true);
      expect(toolStatus(id, scope, cwd).installed).toEqual([]);
      expect(uninstallTool(id, { scope, cwd }).changed).toBe(false);
    }
  });

  it('is left alone when it is not plain JSON', () => {
    const file = toolSettingsPath(id, 'project', cwd);
    put(file, '{ // a comment\n "theme": "dark" }');
    expect(() => installTool(id, { scope: 'project', cwd, trial: false })).toThrow();
    expect(fs.readFileSync(file, 'utf8')).toContain('// a comment');
  });

  it('is repaired when the program it points at is gone', () => {
    installTool(id, { scope: 'project', cwd, trial: false });
    const file = toolSettingsPath(id, 'project', cwd);
    put(file, fs.readFileSync(file, 'utf8').replace(/hook\.js/g, 'moved-away.js'));
    expect(toolStatus(id, 'project', cwd).gone).toContain('moved-away.js');
    expect(refreshTools(cwd)).toEqual([id]);
    expect(toolStatus(id, 'project', cwd).gone).toBeNull();
  });

  it('runs: the installed command logs an event', () => {
    const home = tempDir('tools-run-');
    const r = runToolHook(id, samplePrompt(id, cwd, 'doctor'), { ...process.env, COWAIT_HOME: home });
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    expect(readEvents(home)).toMatchObject([{ k: 'prompt', a: id, sid: 'doctor' }]);
  });
});

describe('what each tool expects', () => {
  it('uses its own units and shapes', () => {
    const codex = addToolHooks('codex', {});
    expect(Object.keys(codex)).toEqual(['hooks']);
    expect(codex.hooks.SessionEnd[0].hooks[0].timeout).toBe(3); // more is refused
    expect(codex.hooks.PostToolUse[0]).toMatchObject({ matcher: '*', hooks: [{ type: 'command', timeout: 10 }] });
    expect(addToolHooks('gemini', {}).hooks.AfterTool[0].hooks[0].timeout).toBe(10000); // milliseconds
    expect(addToolHooks('qwen', {}).hooks.Stop[0].hooks[0].args).toContain(HOOK_MARK);
    const agy = addToolHooks('antigravity', {});
    expect(agy.cowait.PostToolUse[0].matcher).toBe('*');
    expect(agy.cowait.Stop[0].type).toBe('command'); // no matcher level here
  });

  it('keeps a project’s file out of git, and refuses one the team shares', () => {
    const git = (...a: string[]) => execFileSync('git', a, { cwd, stdio: 'pipe', encoding: 'utf8' });
    git('init', '-q');
    installTool('codex', { scope: 'project', cwd, trial: false });
    expect(git('status', '--porcelain')).toBe('');
    uninstallTool('codex', { scope: 'project', cwd });
    put(path.join(cwd, '.codex', 'hooks.json'), { hooks: {} });
    git('add', '-f', '.codex/hooks.json');
    expect(() => installTool('codex', { scope: 'project', cwd, trial: false })).toThrow(/cowait install codex/);
    expect(read(path.join(cwd, '.codex', 'hooks.json'))).toEqual({ hooks: {} });
  });

  it('writes nothing from a throwaway npx run', () => {
    expect(() => installTool('codex', { scope: 'project', cwd, trial: true })).toThrow(/npm install -g/);
    expect(fs.existsSync(path.join(cwd, '.codex'))).toBe(false);
  });
});

describe('one command line for every shell', () => {
  const args = ['C:/my tools/hook.js', '--cowait-hook', '--agent=codex'];
  it('leaves the program bare on Windows, or uses its name when its path has a space', () => {
    expect(shellLine({ command: 'C:/nodejs/node.exe', args }, 'win32')).toBe('C:\\nodejs\\node.exe "C:\\my tools\\hook.js" --cowait-hook --agent=codex');
    expect(shellLine({ command: 'C:\\Program Files\\nodejs\\node.exe', args }, 'win32')).toMatch(/^node "/);
    expect(shellLine({ command: '/usr/bin/node', args: ["/it's/hook.js"] }, 'linux')).toBe(`/usr/bin/node '/it'\\''s/hook.js'`);
  });

  // Whatever shell the tool picks: each one found on this machine runs the line.
  const shells: [string, string[]][] =
    process.platform === 'win32'
      ? [['cmd', []], ['powershell', ['-NoProfile', '-Command']], ['pwsh', ['-NoProfile', '-Command']]]
      : [['sh', ['-c']], ['bash', ['-c']], ['zsh', ['-c']], ['fish', ['-c']], ['nu', ['-c']], ['pwsh', ['-NoProfile', '-Command']]];
  for (const [shell, flags] of shells) {
    const here = shell === 'cmd' || spawnSync(shell, shell.endsWith('sh') && flags.length > 1 ? [...flags, '1'] : [...flags, 'echo 1'], { stdio: 'ignore', timeout: 20000 }).status === 0;
    it.skipIf(!here)(`runs in ${shell}`, () => {
      const dir = path.join(tempDir('tools-shell-'), 'with a space');
      fs.mkdirSync(dir);
      const script = path.join(dir, 'say.cjs');
      fs.writeFileSync(script, 'console.log(JSON.stringify(process.argv.slice(2)))');
      const line = shellLine({ command: process.execPath, args: [script, HOOK_MARK, '--agent=codex'] });
      const r =
        shell === 'cmd'
          ? spawnSync(process.env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', `"${line}"`], { encoding: 'utf8', windowsVerbatimArguments: true })
          : spawnSync(shell, [...flags, line], { encoding: 'utf8', timeout: 30000 });
      expect(r.stdout.trim(), r.stderr).toBe(JSON.stringify([HOOK_MARK, '--agent=codex']));
    });
  }
});

describe('settings Cowait must not touch', () => {
  it('says which file still has its hooks when a comment makes it unreadable', () => {
    installTool('gemini', { scope: 'user', cwd, trial: false });
    const file = toolSettingsPath('gemini', 'user', cwd);
    expect(unreadableHooks('gemini', 'user', cwd)).toBeNull();
    fs.writeFileSync(file, '// my note\n' + fs.readFileSync(file, 'utf8'));
    expect(unreadableHooks('gemini', 'user', cwd)).toBe(file);
    fs.writeFileSync(file, '// nothing of ours\n{}');
    expect(unreadableHooks('gemini', 'user', cwd)).toBeNull();
  });

  it('keeps this machine\'s paths out of a Claude Code project file that is committed', () => {
    const file = toolSettingsPath('claude', 'project', cwd);
    put(file, {});
    execFileSync('git', ['init', '-q'], { cwd });
    execFileSync('git', ['add', '-f', '.claude/settings.local.json'], { cwd });
    expect(() => installTool('claude', { scope: 'project', cwd, trial: false })).toThrow(/settings\.local\.json/);
    expect(read(file)).toEqual({});
  });
});
